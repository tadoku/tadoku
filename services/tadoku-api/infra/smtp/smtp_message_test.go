package smtp_test

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/textproto"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	smtpinfra "github.com/tadoku/tadoku/services/tadoku-api/infra/smtp"
)

var messageID = uuid.MustParse("11111111-1111-4111-8111-111111111111")

const awkwardText = "Hi 読者,\n" +
	".a line that needs dot-stuffing\n" +
	"a=b with trailing space \n" +
	"0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789\n" +
	"end"

const headers = "From: no-reply@tadoku.app\r\n" +
	"To: reader@example.com\r\n" +
	"Subject: Reset your password\r\n" +
	"Message-ID: <11111111-1111-4111-8111-111111111111@tadoku.app>\r\n" +
	"X-SES-SOURCE-ARN: arn:source\r\n" +
	"X-SES-FROM-ARN: arn:from\r\n" +
	"X-SES-RETURN-PATH-ARN: arn:return\r\n" +
	"MIME-Version: 1.0\r\n"

func TestSendTextOnlyMessageIsUnchanged(t *testing.T) {
	t.Parallel()
	config, messages := startSMTPFixture(t, true)
	sender, err := smtpinfra.New(config)
	if err != nil {
		t.Fatal(err)
	}

	providerID, err := sender.Send(
		context.Background(),
		messageID,
		"reader@example.com",
		"Reset your password",
		awkwardText,
		nil,
	)

	if err != nil {
		t.Fatal(err)
	}
	if providerID != "fixture-message-id" {
		t.Errorf("provider message ID=%q, want fixture-message-id", providerID)
	}
	want := headers +
		"Content-Type: text/plain; charset=utf-8\r\n" +
		"Content-Transfer-Encoding: quoted-printable\r\n" +
		"\r\n" +
		"Hi =E8=AA=AD=E8=80=85,\r\n" +
		"..a line that needs dot-stuffing\r\n" +
		"a=3Db with trailing space=20\r\n" +
		"012345678901234567890123456789012345678901234567890123456789012345678901234=\r\n" +
		"5678901234567890123456789\r\n" +
		"end\r\n"
	if got := string(receive(t, messages)); got != want {
		t.Errorf("text-only message changed:\n got %q\nwant %q", got, want)
	}
}

func TestSendTextOnlyNormalizesBareCarriageReturn(t *testing.T) {
	t.Parallel()
	config, messages := startSMTPFixture(t, true)
	sender, err := smtpinfra.New(config)
	if err != nil {
		t.Fatal(err)
	}
	text := "a\r読\nb"

	_, err = sender.Send(context.Background(), messageID, "reader@example.com", "Reset your password", text, nil)
	if err != nil {
		t.Fatal(err)
	}

	want := headers +
		"Content-Type: text/plain; charset=utf-8\r\n" +
		"Content-Transfer-Encoding: quoted-printable\r\n" +
		"\r\n" +
		"a\r\n" +
		"=E8=AA=AD\r\n" +
		"b\r\n"
	if got := string(receive(t, messages)); got != want {
		t.Errorf("text-only bare CR message:\n got %q\nwant %q", got, want)
	}
}

func TestSendMultipartAlternative(t *testing.T) {
	t.Parallel()
	config, messages := startSMTPFixture(t, true)
	sender, err := smtpinfra.New(config)
	if err != nil {
		t.Fatal(err)
	}
	first := sendMultipart(t, sender, messages, "Open https://tadoku.app", `<a href="https://tadoku.app">Open</a>`)
	boundary := first.boundary

	cases := []struct {
		name, text, html string
	}{
		{
			name: "non-ascii, dot-stuffing and long lines",
			text: awkwardText,
			html: "<p>読者</p>\n.<br>\n<p>" + strings.Repeat("<span>long</span>", 200) + "</p>",
		},
		{
			name: "bare carriage return before non-ascii",
			text: "a\r読\nb",
			html: "<p>a\r読\nb</p>",
		},
		{
			name: "boundary and header lookalikes",
			text: "--" + boundary + "\r\nContent-Type: text/html\r\n\r\n" +
				"Bcc: attacker@example.com\n--" + boundary + "--",
			html: "--" + boundary + "--\n<p>\r\n\r\nBcc: attacker@example.com</p>",
		},
	}
	for _, tc := range cases {
		got := sendMultipart(t, sender, messages, tc.text, tc.html)

		if want := normalizeLineBreaks(tc.text); got.text != want {
			t.Errorf("%s: text part=%q, want %q", tc.name, got.text, want)
		}
		if want := normalizeLineBreaks(tc.html); got.html != want {
			t.Errorf("%s: html part=%q, want %q", tc.name, got.html, want)
		}
	}
}

func TestSendEncodesNonASCIISubject(t *testing.T) {
	t.Parallel()
	config, messages := startSMTPFixture(t, true)
	sender, err := smtpinfra.New(config)
	if err != nil {
		t.Fatal(err)
	}
	subject := "多読: recover your account"

	_, err = sender.Send(context.Background(), messageID, "reader@example.com", subject, "Hi", nil)

	if err != nil {
		t.Fatal(err)
	}
	header, err := textproto.NewReader(bufio.NewReader(bytes.NewReader(receive(t, messages)))).ReadMIMEHeader()
	if err != nil {
		t.Fatal(err)
	}
	raw := header.Get("Subject")
	if strings.ContainsFunc(raw, func(r rune) bool { return r > 127 }) {
		t.Errorf("Subject header %q is not ASCII", raw)
	}
	decoded, err := new(mime.WordDecoder).DecodeHeader(raw)
	if err != nil || decoded != subject {
		t.Errorf("Subject header %q decodes to %q (%v), want %q", raw, decoded, err, subject)
	}
}

func TestSendRejectsHeaderInjection(t *testing.T) {
	t.Parallel()
	config, messages := startSMTPFixture(t, true)
	sender, err := smtpinfra.New(config)
	if err != nil {
		t.Fatal(err)
	}
	html := "<p>Hi</p>"

	cases := []struct {
		name, recipient, subject string
		html                     *string
	}{
		{"subject line break", "reader@example.com", "Hi\r\nBcc: attacker@example.com", &html},
		{"recipient line break", "reader@example.com\r\nBcc: attacker@example.com", "Hi", &html},
	}
	for _, tc := range cases {
		_, err := sender.Send(context.Background(), messageID, tc.recipient, tc.subject, "Hi", tc.html)

		if err == nil {
			t.Errorf("%s: Send accepted the message", tc.name)
		}
	}
	if len(messages) != 0 {
		t.Errorf("SMTP fixture received %d rejected messages", len(messages))
	}
}

type multipartMessage struct {
	boundary, text, html string
}

func sendMultipart(
	t *testing.T,
	sender *smtpinfra.Sender,
	messages <-chan []byte,
	text, html string,
) multipartMessage {
	t.Helper()

	_, err := sender.Send(context.Background(), messageID, "reader@example.com", "Reset your password", text, &html)
	if err != nil {
		t.Fatal(err)
	}
	raw := receive(t, messages)
	if bytes.Count(raw, []byte("\n")) != bytes.Count(raw, []byte("\r\n")) {
		t.Errorf("message has a bare line feed:\n%q", raw)
	}
	if !bytes.HasPrefix(raw, []byte(headers)) {
		t.Errorf("message headers changed:\n%q", raw)
	}

	unstuffed, err := textproto.NewReader(bufio.NewReader(io.MultiReader(
		bytes.NewReader(raw),
		strings.NewReader(".\r\n"),
	))).ReadDotBytes()
	if err != nil {
		t.Fatal(err)
	}
	message := textproto.NewReader(bufio.NewReader(bytes.NewReader(unstuffed)))
	header, err := message.ReadMIMEHeader()
	if err != nil {
		t.Fatal(err)
	}
	if encoding := header.Get("Content-Transfer-Encoding"); encoding != "" {
		t.Errorf("multipart Content-Transfer-Encoding=%q, want none", encoding)
	}
	mediaType, params, err := mime.ParseMediaType(header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/alternative" || params["boundary"] == "" {
		t.Fatalf("Content-Type=%q, want multipart/alternative with a boundary", header.Get("Content-Type"))
	}

	body, err := io.ReadAll(message.R)
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(string(body), "\n") {
		if len(line) > 76 {
			t.Errorf("body line has %d characters, want at most 76: %q", len(line), line)
		}
	}

	parts := multipart.NewReader(bytes.NewReader(body), params["boundary"])
	result := multipartMessage{boundary: params["boundary"]}
	for _, part := range []struct {
		contentType string
		decoded     *string
	}{
		{"text/plain; charset=utf-8", &result.text},
		{"text/html; charset=utf-8", &result.html},
	} {
		raw, err := parts.NextRawPart()
		if err != nil {
			t.Fatalf("missing %s part: %v", part.contentType, err)
		}
		if got := raw.Header.Get("Content-Type"); got != part.contentType {
			t.Errorf("part Content-Type=%q, want %q", got, part.contentType)
		}
		if got := raw.Header.Get("Content-Transfer-Encoding"); got != "quoted-printable" {
			t.Errorf("%s Content-Transfer-Encoding=%q, want quoted-printable", part.contentType, got)
		}
		decoded, err := io.ReadAll(quotedprintable.NewReader(raw))
		if err != nil {
			t.Fatalf("%s is not valid quoted-printable: %v", part.contentType, err)
		}
		*part.decoded = normalizeLineBreaks(string(decoded))
	}
	if _, err := parts.NextRawPart(); !errors.Is(err, io.EOF) {
		t.Errorf("after the html part got %v, want exactly two parts", err)
	}
	return result
}

func normalizeLineBreaks(value string) string {
	return strings.ReplaceAll(strings.ReplaceAll(value, "\r\n", "\n"), "\r", "\n")
}

func receive(t *testing.T, messages <-chan []byte) []byte {
	t.Helper()

	select {
	case raw := <-messages:
		return raw
	case <-time.After(5 * time.Second):
		t.Fatal("SMTP fixture received no message")
		return nil
	}
}
