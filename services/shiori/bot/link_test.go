package bot_test

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/iotest"
	"testing/synctest"
	"time"

	"github.com/tadoku/tadoku/services/shiori/bot"
)

// A rate limit or a dropped connection must not end /link, reset a slow_down, or shorten Retry-After.
// A 503, denial, expiry or 200 without a token must end it. Use the virtual clock to measure the gap between
// token requests.
func TestLinkKeepsPollInterval(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		issuer := &deviceIssuer{t: t}
		shiori, err := bot.New(t.Context(), bot.Config{
			Issuer: "https://issuer.test", API: "https://issuer.test/api/v1", HTTP: &http.Client{Transport: issuer},
		}, nil)
		if err != nil {
			t.Fatal(err)
		}
		started, err := shiori.StartLink(t.Context(), "alice")
		if err != nil {
			t.Fatal(err)
		}
		_, err = shiori.FinishLink(t.Context(), "alice", started)
		if err == nil || !strings.Contains(err.Error(), "access_denied") {
			t.Fatalf("after %d polls got %v, want access_denied", issuer.polls, err)
		}

		issuer.polls = 0
		started, err = shiori.StartLink(t.Context(), "alice")
		if err != nil {
			t.Fatal(err)
		}
		started.Expiry = time.Now().Add(40 * time.Second)
		_, err = shiori.FinishLink(t.Context(), "alice", started)
		if !errors.Is(err, context.DeadlineExceeded) || issuer.polls != 3 {
			t.Fatalf("after %d polls got %v, want expiry after 3 polls", issuer.polls, err)
		}

		for _, reply := range []struct {
			status           int
			retryAfter, want string
		}{
			{503, "", "temporarily_unavailable"},
			{503, "21", "temporarily_unavailable"},
			{200, "", "missing access_token"},
		} {
			issuer.polls, issuer.status, issuer.retryAfter = 0, reply.status, reply.retryAfter
			started, err = shiori.StartLink(t.Context(), "alice")
			if err != nil {
				t.Fatal(err)
			}
			_, err = shiori.FinishLink(t.Context(), "alice", started)
			if err == nil || !strings.Contains(err.Error(), reply.want) || issuer.polls != 1 {
				t.Errorf("%d with Retry-After %q: got %v after %d polls, want %s after one poll",
					reply.status, reply.retryAfter, err, issuer.polls, reply.want)
			}
		}
	})
}

type deviceIssuer struct {
	t          *testing.T
	last       time.Time
	polls      int
	status     int
	retryAfter string
}

func (s *deviceIssuer) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Body != nil {
		defer r.Body.Close()
	}
	response := &http.Response{StatusCode: 200, Header: make(http.Header)}
	response.Header.Set("Content-Type", "application/json")
	var body string
	switch r.URL.Path {
	case "/.well-known/oauth-authorization-server":
		body = `{"issuer":"https://issuer.test","device_authorization_endpoint":"https://issuer.test/device",` +
			`"token_endpoint":"https://issuer.test/token"}`
	case "/device":
		s.last = time.Now()
		body = `{"device_code":"d","expires_in":600,"interval":5}`
	case "/token":
		if s.status == 503 {
			s.polls++
			response.StatusCode = 503
			if s.retryAfter != "" {
				response.Header.Set("Retry-After", s.retryAfter)
			}
			body = `{"error":"temporarily_unavailable"}`
			break
		}
		if s.status == 200 {
			s.polls++
			body = "{}"
			break
		}
		replies := []struct {
			after            time.Duration
			status           int
			code, retryAfter string
		}{
			{5, 400, "slow_down", ""},
			{10, 400, "slow_down", ""},
			{15, 502, "temporarily_unavailable", ""},
			{15, 400, "authorization_pending", ""},
			{15, 429, "temporarily_unavailable", "21"},
			{21, 0, "", ""},
			{15, 400, "", ""},
			{15, 400, "access_denied", ""},
		}
		if s.polls >= len(replies) {
			s.t.Fatal("polled again after denial")
		}
		reply := replies[s.polls]
		s.polls++
		if got := time.Since(s.last); got != reply.after*time.Second {
			s.t.Errorf("poll %d after %s, want %ds", s.polls, got, reply.after)
		}
		s.last = time.Now()
		if reply.status == 0 {
			return nil, io.ErrUnexpectedEOF
		}
		response.StatusCode = reply.status
		response.Header.Set("Retry-After", reply.retryAfter)
		if reply.code == "" {
			response.Body = io.NopCloser(iotest.ErrReader(io.ErrUnexpectedEOF))
			return response, nil
		}
		body = `{"error":"` + reply.code + `"}`
	default:
		s.t.Fatalf("unexpected request to %s", r.URL.Path)
	}
	response.Body = io.NopCloser(strings.NewReader(body))
	return response, nil
}
