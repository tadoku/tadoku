package discord

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode"

	"github.com/tadoku/tadoku/services/common/postgresconfig"
)

// Webhook posts to one Discord webhook URL, which holds the webhook's token and stays out of every error. Its client
// follows no redirect: a redirect would turn the post into a GET Discord answers 200, and send the URL on as Referer.
type Webhook struct {
	url    postgresconfig.Secret
	client *http.Client
}

type message struct {
	Content         string          `json:"content"`
	AllowedMentions allowedMentions `json:"allowed_mentions"`
}

type allowedMentions struct {
	Parse []string `json:"parse"`
}

func New(webhookURL postgresconfig.Secret) (*Webhook, error) {
	parsed, err := url.Parse(webhookURL.Reveal())
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" {
		return nil, errors.New("discord webhook URL must be an absolute http or https URL")
	}
	return &Webhook{url: webhookURL, client: &http.Client{
		Timeout:       15 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}, nil
}

// Post shows text in the channel exactly as written: Discord renders none of its markdown and notifies no one it
// mentions. An answer other than 2xx is an error.
func (w *Webhook) Post(ctx context.Context, text string) error {
	body, err := json.Marshal(message{Content: literal(text), AllowedMentions: allowedMentions{Parse: []string{}}})
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, w.url.Reveal(), bytes.NewReader(body))
	if err != nil {
		return errors.New("build discord webhook request")
	}
	request.Header.Set("Content-Type", "application/json")

	response, err := w.client.Do(request)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("discord webhook unreachable")
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 64<<10))
	if response.StatusCode < 200 || response.StatusCode > 299 {
		return fmt.Errorf("discord webhook answered %d", response.StatusCode)
	}
	return nil
}

// literal escapes every ASCII punctuation character with a backslash, which Discord's markdown shows as the character
// itself, and turns control characters such as line breaks into spaces, so the notice stays one line.
func literal(text string) string {
	var escaped strings.Builder
	for _, r := range text {
		if unicode.IsControl(r) {
			r = ' '
		}
		if strings.ContainsRune("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~", r) {
			escaped.WriteByte('\\')
		}
		escaped.WriteRune(r)
	}
	return escaped.String()
}
