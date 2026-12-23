package emailrender_test

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/infra/emailrender"
)

var recoveryData = map[string]string{"recovery_url": "https://account.tadoku.app/identity/recovery/secret"}

func TestRenderReturnsContent(t *testing.T) {
	t.Parallel()
	var request struct {
		Template string            `json:"template"`
		Data     map[string]string `json:"data"`
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/render" {
			t.Errorf("request %s %s, want POST /render", r.Method, r.URL.Path)
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
		}
		respond(w, http.StatusOK, `{"subject":"Recover","html":"<p>Recover</p>","text":"Recover"}`)
	}))
	t.Cleanup(server.Close)
	renderer, err := emailrender.New(server.URL, time.Second)
	if err != nil {
		t.Fatal(err)
	}

	subject, text, html, err := renderer.Render(t.Context(), "account.recovery", recoveryData)

	if err != nil {
		t.Fatal(err)
	}
	if subject != "Recover" || text != "Recover" || html != "<p>Recover</p>" {
		t.Errorf("content=%q %q %q, want the renderer's content", subject, text, html)
	}
	if request.Template != "account.recovery" || request.Data["recovery_url"] != recoveryData["recovery_url"] {
		t.Errorf("request=%+v, want the template and its data", request)
	}
}

func TestRenderDoesNotFollowRedirect(t *testing.T) {
	t.Parallel()
	var targetHits atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		targetHits.Add(1)
	}))
	t.Cleanup(target.Close)
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL+"/render", http.StatusTemporaryRedirect)
	}))
	t.Cleanup(source.Close)
	renderer, err := emailrender.New(source.URL, time.Second)
	if err != nil {
		t.Fatal(err)
	}

	_, _, _, err = renderer.Render(t.Context(), "account.recovery", recoveryData)

	if err == nil {
		t.Error("Render accepted a redirect response")
	}
	if targetHits.Load() != 0 {
		t.Errorf("redirect target was hit %d times, want 0", targetHits.Load())
	}
}

func TestRenderRejectsFailedResponses(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		status int
		body   string
	}{
		{"invalid data", http.StatusBadRequest, `{"error":"invalid data for account.recovery"}`},
		{"render failure", http.StatusInternalServerError, `{"error":"render failed"}`},
		{"unexpected status", http.StatusNotFound, `{"error":"not found"}`},
		{"malformed body", http.StatusOK, `{"subject":`},
		{"empty subject", http.StatusOK, `{"subject":"","html":"<p>Recover</p>","text":"Recover"}`},
		{"empty html", http.StatusOK, `{"subject":"Recover","html":"","text":"Recover"}`},
		{"empty text", http.StatusOK, `{"subject":"Recover","html":"<p>Recover</p>","text":""}`},
		{"missing fields", http.StatusOK, `{}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				respond(w, tc.status, tc.body)
			}))
			t.Cleanup(server.Close)
			renderer, err := emailrender.New(server.URL, time.Second)
			if err != nil {
				t.Fatal(err)
			}

			_, _, _, err = renderer.Render(t.Context(), "account.recovery", recoveryData)

			if err == nil {
				t.Error("Render accepted the response")
			}
		})
	}
}

func TestRenderTimesOut(t *testing.T) {
	t.Parallel()
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-release }))
	t.Cleanup(server.Close)
	t.Cleanup(func() { close(release) })
	renderer, err := emailrender.New(server.URL, 50*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}

	started := time.Now()
	_, _, _, err = renderer.Render(t.Context(), "account.recovery", recoveryData)

	if err == nil {
		t.Error("Render returned no error after its timeout")
	}
	if elapsed := time.Since(started); elapsed > 5*time.Second {
		t.Errorf("Render returned after %s, want its 50ms timeout", elapsed)
	}
}

func TestRenderUnreachable(t *testing.T) {
	t.Parallel()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := listener.Addr().String()
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	renderer, err := emailrender.New("http://"+address, time.Second)
	if err != nil {
		t.Fatal(err)
	}

	_, _, _, err = renderer.Render(context.Background(), "account.recovery", recoveryData)

	if err == nil {
		t.Error("Render against a closed port returned no error")
	}
}

func TestRenderRejectsUnmappedTemplate(t *testing.T) {
	t.Parallel()
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		respond(w, http.StatusOK, `{"subject":"Recover","html":"<p>Recover</p>","text":"Recover"}`)
	}))
	t.Cleanup(server.Close)
	renderer, err := emailrender.New(server.URL, time.Second)
	if err != nil {
		t.Fatal(err)
	}

	_, _, _, err = renderer.Render(t.Context(), "account.unknown", recoveryData)

	if err == nil {
		t.Error("Render accepted a template the renderer does not define")
	}
	if requests.Load() != 0 {
		t.Errorf("Render sent %d requests for an unmapped template, want 0", requests.Load())
	}
}

func TestNewRejectsInvalidConfig(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name, url string
		timeout   time.Duration
	}{
		{"relative URL", "tadoku-email", time.Second},
		{"unsupported scheme", "ftp://tadoku-email", time.Second},
		{"missing host", "http://:4455", time.Second},
		{"credentials", "http://user:pass@tadoku-email", time.Second},
		{"query", "http://tadoku-email?x=1", time.Second},
		{"fragment", "http://tadoku-email#frag", time.Second},
		{"zero timeout", "http://tadoku-email", 0},
	}
	for _, tc := range cases {
		if _, err := emailrender.New(tc.url, tc.timeout); err == nil {
			t.Errorf("%s: New accepted %q with timeout %s", tc.name, tc.url, tc.timeout)
		}
	}
	if _, err := emailrender.New("http://tadoku-email", time.Second); err != nil {
		t.Errorf("New rejected a valid URL: %v", err)
	}
}

func respond(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}
