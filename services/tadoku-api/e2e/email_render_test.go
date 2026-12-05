package e2e_test

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/app/worker"
	"github.com/tadoku/tadoku/services/tadoku-api/features/email"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/emailrender"
	smtpinfra "github.com/tadoku/tadoku/services/tadoku-api/infra/smtp"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

// emailRenderer serves tadoku-email's POST /render. It renders the subject "Rendered <template>" and, as text and
// inside <pre> as HTML, each data value as a "name: value" line in name order. It closes every connection after its
// response, so no idle client connection outlives a synctest bubble.
type emailRenderer struct {
	url      string
	close    func()
	mu       sync.Mutex
	requests int
	status   int
}

func newEmailRenderer() *emailRenderer {
	fixture := &emailRenderer{status: http.StatusOK}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /render", func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Template string            `json:"template"`
			Data     map[string]string `json:"data"`
		}
		err := json.NewDecoder(r.Body).Decode(&request)
		fixture.mu.Lock()
		fixture.requests++
		status := fixture.status
		fixture.mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		if err != nil || status != http.StatusOK {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte(`{"error":"render failed"}`))
			return
		}
		text := renderedText(request.Data)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"subject": "Rendered " + request.Template,
			"html":    "<pre>" + text + "</pre>",
			"text":    text,
		})
	})
	server := httptest.NewUnstartedServer(mux)
	server.Config.SetKeepAlivesEnabled(false)
	server.Start()
	fixture.url, fixture.close = server.URL, server.Close
	return fixture
}

func emailRendererServer(t *testing.T) *emailRenderer {
	t.Helper()
	fixture := newEmailRenderer()
	t.Cleanup(fixture.close)
	return fixture
}

func renderedText(data map[string]string) string {
	lines := make([]string, 0, len(data))
	for _, name := range slices.Sorted(maps.Keys(data)) {
		lines = append(lines, name+": "+data[name])
	}
	return strings.Join(lines, "\n")
}

func (r *emailRenderer) renderer(t *testing.T) *emailrender.Renderer {
	t.Helper()
	renderer, err := emailrender.New(r.url, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	return renderer
}

func (r *emailRenderer) set(status int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.status = status
}

func (r *emailRenderer) count() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.requests
}

func findEmail(t *testing.T, ctx context.Context, service *email.Service, id uuid.UUID) email.Email {
	t.Helper()
	row, err := service.Find(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	return row
}

func TestEmailRendersOnFirstAttemptAndReusesContent(t *testing.T) {
	api.reset(t, "")
	renderer := emailRendererServer(t)
	fixture := emailSMTPServer(t, true)
	sender, err := smtpinfra.New(fixture.config)
	if err != nil {
		t.Fatal(err)
	}
	service := email.NewService(email.NewRepository(api.db.AppPool), sender, renderer.renderer(t))
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	message := recoveryMail()

	id := writeEmail(t, ctx, service, message)
	if row := findEmail(t, ctx, service, id); row.Content != nil || renderer.count() != 0 {
		t.Fatalf("after Write content=%+v renderer requests=%d, want none", row.Content, renderer.count())
	}

	if err := service.SendAttempt(ctx, id, false); err == nil {
		t.Fatal("attempt against the rejecting SMTP server returned nil")
	}
	row := findEmail(t, ctx, service, id)
	want := email.Content{
		Subject: "Rendered account.recovery",
		Text:    "recovery_url: " + message.Params["recovery_url"],
	}
	if _, ok := row.Delivery.(email.Pending); !ok || row.Content == nil ||
		row.Content.Subject != want.Subject ||
		row.Content.Text != want.Text ||
		row.Content.HTML == nil ||
		!strings.Contains(*row.Content.HTML, message.Params["recovery_url"]) {
		t.Fatalf("after a failed send delivery=%+v content=%+v, want pending with the rendered content",
			row.Delivery,
			row.Content,
		)
	}

	fixture.mu.Lock()
	fixture.reject = false
	fixture.mu.Unlock()
	if err := service.SendAttempt(ctx, id, false); err != nil {
		t.Fatal(err)
	}
	if err := service.Send(ctx, id); err != nil {
		t.Fatal(err)
	}

	if _, ok := findEmail(t, ctx, service, id).Delivery.(email.Sent); !ok {
		t.Errorf("delivery=%+v, want sent", findEmail(t, ctx, service, id).Delivery)
	}
	if renderer.count() != 1 {
		t.Errorf("renderer requests=%d, want 1: stored content is reused", renderer.count())
	}
	fixture.mu.Lock()
	defer fixture.mu.Unlock()
	if len(fixture.messages) != 1 ||
		!strings.Contains(fixture.messages[0], "\nSubject: Rendered account.recovery\n") ||
		!strings.Contains(fixture.messages[0], "multipart/alternative") ||
		!strings.Contains(fixture.messages[0], "Content-Type: text/html; charset=utf-8") {
		t.Errorf("SMTP messages=%q, want one multipart/alternative message with the rendered subject", fixture.messages)
	}
}

// The emails columns are read through to_jsonb, so the check still passes once they are dropped.
func TestEmailWriteStoresNoPlainText(t *testing.T) {
	api.reset(t, "")
	err := resetRelationships(t.Context(),
		api.db.Pool,
		"testdata/journeys/relationships.json",
		"testdata/journeys/TenantIsolation/relationships.json",
	)
	if err != nil {
		t.Fatal(err)
	}
	tokens := emailTokens(t)
	renderer := emailRendererServer(t)
	service := email.NewService(email.NewRepository(api.db.AppPool), nil, renderer.renderer(t))
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	message := recoveryMail()
	id := writeEmail(t, ctx, service, message)

	var legacy string
	err = api.db.Pool.QueryRow(t.Context(), `select coalesce(to_jsonb(e)->>'subject', '') ||
			coalesce(to_jsonb(e)->>'body', '')
		from emails as e
		where id = $1`,
		id,
	).Scan(&legacy)
	if err != nil {
		t.Fatal(err)
	}
	if legacy != "" {
		t.Errorf("emails subject and body = %q, want both empty", legacy)
	}

	type read struct {
		Subject *string `json:"subject"`
		Body    *string `json:"body"`
		HTML    *string `json:"html"`
	}
	var unrendered read
	raw := emailRequest(t, tokens["admin"], http.MethodGet, "/emails/"+id.String(), "", 200)
	if err := json.Unmarshal(raw, &unrendered); err != nil {
		t.Fatal(err)
	}
	if unrendered != (read{}) {
		t.Fatalf("unrendered email read=%s, want no subject, body or html", raw)
	}

	if err := service.Send(ctx, id); err != nil {
		t.Fatal(err)
	}
	var rendered read
	raw = emailRequest(t, tokens["admin"], http.MethodGet, "/emails/"+id.String(), "", 200)
	if err := json.Unmarshal(raw, &rendered); err != nil {
		t.Fatal(err)
	}
	if rendered.Subject == nil || *rendered.Subject != "Rendered account.recovery" || rendered.HTML == nil ||
		rendered.Body == nil || *rendered.Body != "recovery_url: "+message.Params["recovery_url"] {
		t.Errorf("rendered email read=%s, want the renderer's subject, text and html", raw)
	}
}

func TestEmailRenderFailureThenReplayInHeldTenant(t *testing.T) {
	api.reset(t, "")
	renderer := emailRendererServer(t)
	renderer.set(http.StatusInternalServerError)
	service := email.NewService(email.NewRepository(api.db.AppPool), nil, renderer.renderer(t))
	key, _ := tenant.Parse("e2e/email-render")
	_, err := api.db.Pool.Exec(t.Context(), "insert into tenants (key, kind) values ($1, 'test')", key.String())
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		_, _ = api.db.Pool.Exec(context.Background(), "delete from tenants where key=$1", key.String())
	}()
	ctx := tenant.WithKey(t.Context(), key)
	id := writeEmail(t, ctx, service, recoveryMail())

	if err := service.SendAttempt(ctx, id, false); err == nil {
		t.Fatal("attempt with a failing renderer returned nil")
	}
	if row := findEmail(t, ctx, service, id); row.Delivery != (email.Pending{}) || row.Content != nil {
		t.Fatalf("after a non-final render failure delivery=%+v content=%+v, want pending without content",
			row.Delivery,
			row.Content,
		)
	}

	if err := service.SendAttempt(ctx, id, true); err == nil {
		t.Fatal("final attempt with a failing renderer returned nil")
	}
	row := findEmail(t, ctx, service, id)
	if failed, ok := row.Delivery.(email.Failed); !ok || failed.Error == "" || row.Content != nil {
		t.Fatalf("after the final render failure delivery=%+v content=%+v, want failed without content",
			row.Delivery,
			row.Content,
		)
	}

	var jobID int64
	err = api.db.Pool.QueryRow(ctx, `update jobs
		set state = 'failed', attempts = 5, failed_at = now(), last_error = 'handler_error'
		where tenant = $1
			and payload->>'email_id' = $2
		returning id`,
		key.String(),
		id.String(),
	).Scan(&jobID)
	if err != nil {
		t.Fatal(err)
	}
	renderer.set(http.StatusOK)
	queue := jobqueue.NewService(jobqueue.NewRepository(api.db.AppPool))
	replayID, err := worker.Replay(ctx, api.db.AppPool, queue, jobID, "operator", "renderer repaired")
	if err != nil {
		t.Fatal(err)
	}
	scope, _ := jobqueue.OnlyTenant(key)
	runEmailWorkerUntilSettled(t, ctx, emailWorker(t, service, api.db.AppPool, scope), replayID)

	row = findEmail(t, ctx, service, id)
	if row.Delivery != (email.Held{}) || row.Content == nil || row.Content.HTML == nil {
		t.Errorf("after replay delivery=%+v content=%+v, want held with rendered html", row.Delivery, row.Content)
	}
	if renderer.count() != 3 {
		t.Errorf("renderer requests=%d, want 3", renderer.count())
	}
}

func TestEmailSendWithoutRendererStoresNoContent(t *testing.T) {
	api.reset(t, "")
	service := email.NewService(email.NewRepository(api.db.AppPool), nil, nil)
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	id := writeEmail(t, ctx, service, recoveryMail())

	if err := service.SendAttempt(ctx, id, false); err == nil {
		t.Fatal("attempt without a renderer returned nil")
	}
	if row := findEmail(t, ctx, service, id); row.Delivery != (email.Pending{}) || row.Content != nil {
		t.Fatalf("after an attempt without a renderer delivery=%+v content=%+v, want pending without content",
			row.Delivery,
			row.Content,
		)
	}

	if err := service.SendAttempt(ctx, id, true); err == nil {
		t.Fatal("final attempt without a renderer returned nil")
	}
	row := findEmail(t, ctx, service, id)
	if failed, ok := row.Delivery.(email.Failed); !ok || failed.Error == "" || row.Content != nil {
		t.Errorf("after the final attempt delivery=%+v content=%+v, want failed without content",
			row.Delivery,
			row.Content,
		)
	}
}

func runEmailWorkerUntilSettled(t *testing.T, ctx context.Context, application *worker.Application, jobID int64) {
	t.Helper()
	workerCtx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() { done <- application.Run(workerCtx) }()
	defer func() {
		cancel()
		if err := <-done; err != nil {
			t.Error(err)
		}
	}()

	deadline := time.Now().Add(10 * time.Second)
	for {
		var state string
		err := api.db.Pool.QueryRow(ctx, "select state from jobs where id = $1", jobID).Scan(&state)
		if err != nil {
			t.Fatal(err)
		}
		if state == "completed" || state == "failed" {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("job %d state=%s after 10s", jobID, state)
		}
		time.Sleep(20 * time.Millisecond)
	}
}
