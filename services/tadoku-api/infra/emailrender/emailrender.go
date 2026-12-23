package emailrender

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	client "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/emailrender"
)

// Renderer POSTs template data to the email renderer. Its client follows no redirect: a 307/308 would replay
// the body, including recovery_url, to another host.
type Renderer struct{ client *client.ClientWithResponses }

func New(baseURL string, timeout time.Duration) (*Renderer, error) {
	parsed, err := url.Parse(baseURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" ||
		parsed.User != nil || parsed.RawQuery != "" || parsed.ForceQuery || strings.Contains(baseURL, "#") {
		return nil, errors.New("email renderer URL must be an absolute http or https URL")
	}
	if timeout <= 0 {
		return nil, errors.New("email renderer timeout must be positive")
	}

	api, err := client.NewClientWithResponses(baseURL, client.WithHTTPClient(&http.Client{
		Timeout:       timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}))
	if err != nil {
		return nil, err
	}
	return &Renderer{client: api}, nil
}

// Render leaves the renderer's error body out of the returned error, which is stored with the email.
func (r *Renderer) Render(
	ctx context.Context,
	template string,
	params map[string]string,
) (string, string, string, error) {
	name := client.TemplateName(template)
	if !name.Valid() {
		return "", "", "", fmt.Errorf("email renderer has no template %q", template)
	}

	response, err := r.client.RenderWithResponse(ctx, client.RenderRequest{Template: name, Data: params})
	if err != nil {
		return "", "", "", err
	}
	content := response.JSON200
	if content == nil {
		return "", "", "", fmt.Errorf("email renderer returned %s", response.Status())
	}
	if content.Subject == "" || content.Html == "" || content.Text == "" {
		return "", "", "", errors.New("email renderer returned empty content")
	}
	return content.Subject, content.Text, content.Html, nil
}
