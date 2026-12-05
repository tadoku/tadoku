package e2e_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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

type emailRenderer struct {
	url      string
	mu       sync.Mutex
	requests int
	status   int
}

func emailRendererServer(t *testing.T) *emailRenderer {
	t.Helper()
	fixture := &emailRenderer{status: http.StatusOK}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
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
		_ = json.NewEncoder(w).Encode(map[string]string{
			"subject": "Rendered " + request.Template,
			"html":    `<a href="` + request.Data["recovery_url"] + `">Recover</a>`,
			"text":    "Recover: " + request.Data["recovery_url"],
		})
	}))
	t.Cleanup(server.Close)
	fixture.url = server.URL
	return fixture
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
		Text:    "Recover: " + message.Params["recovery_url"],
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

func TestEmailWriteKeepsTextForWorkersThatPredateRendering(t *testing.T) {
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
	fixture := emailSMTPServer(t, false)
	sender, err := smtpinfra.New(fixture.config)
	if err != nil {
		t.Fatal(err)
	}
	service := email.NewService(email.NewRepository(api.db.AppPool), sender, renderer.renderer(t))
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	message := recoveryMail()
	link := message.Params["recovery_url"]
	id := writeEmail(t, ctx, service, message)

	var subject, body string
	err = api.db.Pool.QueryRow(t.Context(), "select subject, body from emails where id = $1", id).Scan(&subject, &body)
	if err != nil {
		t.Fatal(err)
	}
	if subject != "Recover your Tadoku account" || !strings.Contains(body, link) {
		t.Fatalf("emails subject=%q body=%q, want the plain-text message a worker without rendering sends",
			subject,
			body,
		)
	}

	var read struct {
		Subject *string `json:"subject"`
		Body    *string `json:"body"`
		HTML    *string `json:"html"`
	}
	raw := emailRequest(t, tokens["admin"], http.MethodGet, "/emails/"+id.String(), "", 200)
	if err := json.Unmarshal(raw, &read); err != nil {
		t.Fatal(err)
	}
	if read.Subject == nil || *read.Subject != subject || read.Body == nil || *read.Body != body || read.HTML != nil {
		t.Fatalf("unrendered email read=%s, want the plain-text subject and body without html", raw)
	}

	if err := service.SendAttempt(ctx, id, false); err != nil {
		t.Fatal(err)
	}
	row := findEmail(t, ctx, service, id)
	if renderer.count() != 1 || row.Content == nil || row.Content.Subject != "Rendered account.recovery" {
		t.Fatalf("renderer requests=%d content=%+v, want the worker to render despite the plain-text columns",
			renderer.count(),
			row.Content,
		)
	}
	fixture.mu.Lock()
	defer fixture.mu.Unlock()
	if len(fixture.messages) != 1 || !strings.Contains(fixture.messages[0], "\nSubject: Rendered account.recovery\n") {
		t.Errorf("SMTP messages=%q, want one message with the rendered subject", fixture.messages)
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

func TestEmailFallbackRendersTextWithoutRenderer(t *testing.T) {
	api.reset(t, "")
	service := emailService()
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	message := recoveryMail()
	id := writeEmail(t, ctx, service, message)

	if err := service.Send(ctx, id); err != nil {
		t.Fatal(err)
	}

	row := findEmail(t, ctx, service, id)
	if row.Delivery != (email.Held{}) || row.Content == nil ||
		row.Content.Subject != "Recover your Tadoku account" ||
		!strings.Contains(row.Content.Text, message.Params["recovery_url"]) ||
		row.Content.HTML != nil {
		t.Errorf("fallback delivery=%+v content=%+v, want held with the Go text template", row.Delivery, row.Content)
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
