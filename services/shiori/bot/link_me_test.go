package bot_test

import (
	"context"
	"errors"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/tadoku/tadoku/services/shiori/bot"
)

// Once Tadoku has handed over the tokens, a busy /me, a dropped connection or a timeout must not end /link: Shiori
// asks again, less and less often, until Tadoku refuses for good or the code would have expired. A request that
// timed out must not read as the code expiring. Use the virtual clock to measure the gap between requests.
func TestLinkKeepsAskingWhoLinked(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		api := &busyAPI{t: t, replies: []int{429, dropped, timedOut, 503, 502, 500, 403}}
		shiori, err := bot.New(t.Context(), bot.Config{
			Issuer: "https://issuer.test", API: "https://issuer.test/api/v1", HTTP: &http.Client{Transport: api},
		}, nil)
		if err != nil {
			t.Fatal(err)
		}
		started, err := shiori.StartLink(t.Context(), "alice")
		if err != nil {
			t.Fatal(err)
		}
		_, err = shiori.FinishLink(t.Context(), "alice", started)
		if err == nil || !strings.Contains(err.Error(), "403") {
			t.Errorf("got %v, want the 403", err)
		}
		if want := []int{5, 10, 20, 40, 60, 60}; !slices.Equal(api.gaps, want) {
			t.Errorf("asked again after %v seconds, want %v", api.gaps, want)
		}

		api.replies, api.gaps, api.last = []int{timedOut}, nil, time.Time{}
		started, err = shiori.StartLink(t.Context(), "alice")
		if err != nil {
			t.Fatal(err)
		}
		started.Expiry = time.Now().Add(time.Minute)
		_, err = shiori.FinishLink(t.Context(), "alice", started)
		if err == nil || errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("got %v, want an error that isn't the code expiring", err)
		}
		if want := []int{5, 10, 20}; !slices.Equal(api.gaps, want) {
			t.Errorf("asked again after %v seconds, want %v and no request past the code's expiry", api.gaps, want)
		}
	})
}

const dropped, timedOut = 0, -1

// busyAPI approves the device code on the first poll, then answers each /me with the next of replies, repeating
// the last. gaps are the seconds between those requests.
type busyAPI struct {
	t       *testing.T
	replies []int
	last    time.Time
	gaps    []int
}

func (s *busyAPI) RoundTrip(r *http.Request) (*http.Response, error) {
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
		body = `{"device_code":"d","expires_in":600,"interval":5}`
	case "/token":
		body = `{"access_token":"a","refresh_token":"r","token_type":"Bearer","expires_in":3600}`
	case "/api/v1/me":
		if !s.last.IsZero() {
			s.gaps = append(s.gaps, int(time.Since(s.last)/time.Second))
		}
		s.last = time.Now()
		reply := s.replies[0]
		if len(s.replies) > 1 {
			s.replies = s.replies[1:]
		}
		switch reply {
		case dropped:
			return nil, io.ErrUnexpectedEOF
		case timedOut:
			return nil, context.DeadlineExceeded
		}
		response.StatusCode = reply
	default:
		s.t.Fatalf("unexpected request to %s", r.URL.Path)
	}
	response.Body = io.NopCloser(strings.NewReader(body))
	return response, nil
}
