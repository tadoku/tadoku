package smtp

import (
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net"
	"net/mail"
	stdsmtp "net/smtp"
	"net/textproto"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/common/postgresconfig"
)

type Config struct {
	Address, Username, Sender         string
	Password                          postgresconfig.Secret
	SourceARN, FromARN, ReturnPathARN string
	Timeout                           time.Duration
	TLSConfig                         *tls.Config
}

type Sender struct {
	config Config
	host   string
}

func New(config Config) (*Sender, error) {
	host, port, err := net.SplitHostPort(config.Address)
	if err != nil || host == "" || port == "" {
		return nil, errors.New("SMTP address must contain host and port")
	}
	number, err := strconv.ParseUint(port, 10, 16)
	if err != nil || number == 0 {
		return nil, errors.New("SMTP port must be a number from 1 to 65535")
	}
	if config.Timeout <= 0 {
		return nil, errors.New("SMTP timeout must be positive")
	}

	address, err := mail.ParseAddress(config.Sender)
	if err != nil || address.Address != config.Sender || strings.ContainsAny(config.Sender, "\r\n") {
		return nil, errors.New("SMTP sender must be an email address")
	}
	if strings.TrimSpace(config.Username) == "" || strings.TrimSpace(config.Password.Reveal()) == "" {
		return nil, errors.New("SMTP username and password are required")
	}
	for _, value := range []string{config.SourceARN, config.FromARN, config.ReturnPathARN} {
		if strings.TrimSpace(value) == "" || strings.ContainsAny(value, "\r\n") {
			return nil, errors.New("SMTP SES headers are required and cannot contain line breaks")
		}
	}

	if config.TLSConfig == nil {
		config.TLSConfig = &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
	} else {
		config.TLSConfig = config.TLSConfig.Clone()
	}
	return &Sender{config: config, host: host}, nil
}

// Send delivers text alone when html is nil, and otherwise a multipart/alternative message with the text part before
// the HTML part.
func (s *Sender) Send(
	ctx context.Context,
	id uuid.UUID,
	recipient, subject, text string,
	html *string,
) (string, error) {
	parsed, err := mail.ParseAddress(recipient)
	if err != nil || parsed.Address != recipient || strings.ContainsAny(recipient+subject, "\r\n") {
		return "", errors.New("invalid SMTP message headers")
	}
	message, err := s.message(id, recipient, subject, text, html)
	if err != nil {
		return "", err
	}

	bounded, cancel := context.WithTimeout(ctx, s.config.Timeout)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(bounded, "tcp", s.config.Address)
	if err != nil {
		return "", err
	}
	defer conn.Close()

	deadline, _ := bounded.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		return "", err
	}
	stop := context.AfterFunc(bounded, func() { _ = conn.Close() })
	defer stop()

	client, err := stdsmtp.NewClient(conn, s.host)
	if err != nil {
		return "", err
	}
	defer client.Close()
	if ok, _ := client.Extension("STARTTLS"); !ok {
		return "", errors.New("SMTP server requires STARTTLS support")
	}
	if err := client.StartTLS(s.config.TLSConfig); err != nil {
		return "", err
	}
	if err := client.Auth(stdsmtp.PlainAuth("", s.config.Username, s.config.Password.Reveal(), s.host)); err != nil {
		return "", fmt.Errorf("SMTP authentication failed: %w", err)
	}
	if err := client.Mail(s.config.Sender); err != nil {
		return "", err
	}
	if err := client.Rcpt(recipient); err != nil {
		return "", err
	}

	command, err := client.Text.Cmd("DATA")
	if err != nil {
		return "", err
	}
	client.Text.StartResponse(command)
	_, _, err = client.Text.ReadResponse(354)
	client.Text.EndResponse(command)
	if err != nil {
		return "", err
	}

	writer := client.Text.DotWriter()
	if _, err := writer.Write(message); err != nil {
		return "", err
	}
	if err := writer.Close(); err != nil {
		return "", err
	}

	_, response, err := client.Text.ReadResponse(250)
	if err != nil {
		return "", err
	}
	fields := strings.Fields(response)
	if len(fields) == 0 {
		return "", errors.New("SMTP server returned no provider message ID")
	}
	return fields[len(fields)-1], nil
}

// Keep every part quoted-printable, so the "=_" boundary cannot collide with a part, and pass each part through
// lineBreaks first: Go's quotedprintable.Writer drops the LF of "\r<non-ASCII>\n".
func (s *Sender) message(id uuid.UUID, recipient, subject, text string, html *string) ([]byte, error) {
	var message bytes.Buffer
	parts := multipart.NewWriter(&message)
	if err := parts.SetBoundary("=_" + id.String()); err != nil {
		return nil, err
	}

	content := [][2]string{
		{"Content-Type", "text/plain; charset=utf-8"},
		{"Content-Transfer-Encoding", "quoted-printable"},
	}
	if html != nil {
		contentType := mime.FormatMediaType("multipart/alternative", map[string]string{"boundary": parts.Boundary()})
		content = [][2]string{{"Content-Type", contentType}}
	}
	for _, header := range append([][2]string{
		{"From", s.config.Sender},
		{"To", recipient},
		{"Subject", mime.QEncoding.Encode("utf-8", subject)},
		{"Message-ID", fmt.Sprintf("<%s@tadoku.app>", id)},
		{"X-SES-SOURCE-ARN", s.config.SourceARN},
		{"X-SES-FROM-ARN", s.config.FromARN},
		{"X-SES-RETURN-PATH-ARN", s.config.ReturnPathARN},
		{"MIME-Version", "1.0"},
	}, content...) {
		fmt.Fprintf(&message, "%s: %s\r\n", header[0], header[1])
	}
	message.WriteString("\r\n")

	if html == nil {
		if err := writeQuotedPrintable(&message, lineBreaks.Replace(text)); err != nil {
			return nil, err
		}
		return message.Bytes(), nil
	}
	for _, part := range [][2]string{
		{"text/plain; charset=utf-8", text},
		{"text/html; charset=utf-8", *html},
	} {
		writer, err := parts.CreatePart(textproto.MIMEHeader{
			"Content-Type":              {part[0]},
			"Content-Transfer-Encoding": {"quoted-printable"},
		})
		if err != nil {
			return nil, err
		}
		if err := writeQuotedPrintable(writer, lineBreaks.Replace(part[1])); err != nil {
			return nil, err
		}
	}
	if err := parts.Close(); err != nil {
		return nil, err
	}
	return message.Bytes(), nil
}

var lineBreaks = strings.NewReplacer("\r\n", "\n", "\r", "\n")

func writeQuotedPrintable(destination io.Writer, body string) error {
	encoder := quotedprintable.NewWriter(destination)
	if _, err := encoder.Write([]byte(body)); err != nil {
		return err
	}
	return encoder.Close()
}
