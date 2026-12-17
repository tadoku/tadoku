package e2e_test

import (
	"context"
	"io"
	"log/slog"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/app/worker"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/discord"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

// discordWebhook stands in for a Discord webhook: it records every post and answers with the next of its statuses,
// then 204.
type discordWebhook struct {
	url      string
	mu       sync.Mutex
	posts    []string
	statuses []int
}

func startDiscordWebhook(t *testing.T, statuses ...int) *discordWebhook {
	t.Helper()
	hook := &discordWebhook{statuses: statuses}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		body, _ := io.ReadAll(request.Body)
		hook.mu.Lock()
		hook.posts = append(hook.posts,
			request.Method+" "+request.URL.Path+" "+request.Header.Get("Content-Type")+" "+string(body))
		status := http.StatusNoContent
		if len(hook.statuses) > 0 {
			status, hook.statuses = hook.statuses[0], hook.statuses[1:]
		}
		hook.mu.Unlock()
		if status >= 300 && status < 400 {
			w.Header().Set("Location", request.URL.Path)
		}
		w.WriteHeader(status)
	}))
	t.Cleanup(server.Close)
	hook.url = server.URL + "/api/webhooks/1/fixture-token"
	return hook
}

func (hook *discordWebhook) received() []string {
	hook.mu.Lock()
	defer hook.mu.Unlock()
	return append([]string(nil), hook.posts...)
}

const noticedAppName = "**Shiori** @everyone [x](https://e.ex)"

// TestOAuthAppNotice creates an app through the API on the production tenant and runs the worker against a local
// webhook: the create enqueues one notice, the worker posts it as literal text on one line with mentions disabled, and
// a refused or redirected post is retried. Without a webhook, or for a job in any tenant but production, the notice
// completes without a post. TestOAuthAccountAppsJourney shows that an app created in a test tenant enqueues no notice.
func TestOAuthAppNotice(t *testing.T) {
	serialtest.Require(t, "the shared database reset and a worker outside a scenario")
	const (
		post = "POST /api/webhooks/1/fixture-token application/json " +
			`{"content":"New app\\: \\*\\*Shiori\\*\\* \\@everyone \\[x\\]\\(https\\:\\/\\/e\\.ex\\) by Reader One` +
			` · logs\\:read\\, profile\\:read · server app","allowed_mentions":{"parse":[]}}`
	)
	for _, test := range []struct {
		name     string
		webhook  bool
		statuses []int
		tenant   string
		owner    string
		attempts int
		posts    int
	}{
		{name: "posted", webhook: true, attempts: 1, posts: 1},
		{name: "refused post retried", webhook: true, statuses: []int{http.StatusInternalServerError}, attempts: 2,
			posts: 2},
		{name: "no webhook", attempts: 1},
		{name: "redirect not followed", webhook: true, statuses: []int{http.StatusFound}, attempts: 2, posts: 2},
		{name: "job in a branch tenant", webhook: true, tenant: "tadoku/notice-0123abcd", attempts: 1},
		{name: "line break in the owner's name", webhook: true, owner: "Reader\nOne", attempts: 1, posts: 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			resetJourney(t, api, "testdata/journeys/OAuthAccountApps")
			clock := timex.NewClock(fixtureInstant)
			ctx := scenarioContext(t, clock, rand.New(rand.NewSource(1)))
			hook := startDiscordWebhook(t, test.statuses...)

			createNoticedApp(t, ctx)
			if test.tenant != "" {
				_, err := api.db.Pool.Exec(t.Context(), `insert into tenants (key, kind)
					values ($1, 'test')
					on conflict (key) do nothing`, test.tenant)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := api.db.Pool.Exec(t.Context(), "update jobs set tenant = $1", test.tenant); err != nil {
					t.Fatal(err)
				}
			}
			if test.owner != "" {
				_, err := api.db.Pool.Exec(t.Context(), "update users set display_name = $1 where id = $2", test.owner,
					readerUserID)
				if err != nil {
					t.Fatal(err)
				}
			}

			var webhook *discord.Webhook
			if test.webhook {
				var err error
				if webhook, err = discord.New(postgresconfig.NewSecret(hook.url)); err != nil {
					t.Fatal(err)
				}
			}
			state, attempts := runNoticeWorker(t, ctx, clock, webhook)
			if state != "completed" || attempts != test.attempts {
				t.Errorf("notice job state=%s attempts=%d, want completed after %d", state, attempts, test.attempts)
			}
			posts := hook.received()
			if len(posts) != test.posts {
				t.Fatalf("webhook got %d posts, want %d: %q", len(posts), test.posts, posts)
			}
			for _, got := range posts {
				if got != post {
					t.Errorf("post=%s\nwant %s", got, post)
				}
			}
		})
	}
}

// createNoticedApp creates a server app named noticedAppName as Reader One and checks that the create enqueued exactly
// one notice, carrying the app as created and its owner's ID.
func createNoticedApp(t *testing.T, ctx context.Context) {
	t.Helper()
	if err := flipt.Grant(tenant.Production(), featureflags.OauthApps, readerUserID); err != nil {
		t.Fatal(err)
	}
	body := `{"name":"` + noticedAppName + `","scopes":["profile:read","logs:read"],"server":true,"redirect_uris":[]}`
	request := httptest.NewRequestWithContext(ctx, "POST", "/identity/oauth/apps", strings.NewReader(body))
	request.Host = "api.test"
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Origin", "https://account.tadoku.lab")
	request.Header.Set("Cookie", "tadoku_session=UlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlI")
	tokens, err := loadCast([]step{{as: guest}})
	if err != nil {
		t.Fatal(err)
	}
	authorize(request, guest, tokens)
	recorder := httptest.NewRecorder()
	api.handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusCreated {
		t.Fatalf("create app: status=%d body=%s", recorder.Code, recorder.Body)
	}

	rows, err := api.db.Pool.Query(t.Context(), "select tenant, task_type, payload::text from jobs")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var queued []string
	for rows.Next() {
		var key, typ, payload string
		if err := rows.Scan(&key, &typ, &payload); err != nil {
			t.Fatal(err)
		}
		queued = append(queued, key+" "+typ+" "+payload)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	want := `tadoku/prod oauth.announce_app.v1 {"name": "` + noticedAppName +
		`", "scopes": ["logs:read", "profile:read"], "server": true, "owner_id": "` + readerUserID + `"}`
	if len(queued) != 1 || queued[0] != want {
		t.Errorf("queued jobs=%q, want exactly %q", queued, want)
	}
}

// runNoticeWorker runs the base worker until the only job completes or fails, moving business time past each retry,
// and returns the job's final state and attempts.
func runNoticeWorker(
	t *testing.T,
	ctx context.Context,
	clock *timex.Clock,
	webhook *discord.Webhook,
) (state string, attempts int) {
	t.Helper()
	serialtest.Require(t, "a worker outside a scenario")
	scope, err := jobqueue.AllTenantsExcept(jobqueue.WorkerComponent)
	if err != nil {
		t.Fatal(err)
	}
	application, err := worker.NewApplication(workerDependencies(t, api.db.AppPool), worker.Config{
		Scope:           scope,
		Concurrency:     1,
		ShutdownTimeout: 2 * time.Second,
		Logger:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		Discord:         webhook,
	})
	if err != nil {
		t.Fatal(err)
	}
	workerCtx, cancel := context.WithCancel(ctx)
	done := make(chan error, 1)
	go func() { done <- application.Run(workerCtx) }()
	// Test safety: the worker stops on every path, a failed assertion included, before the next case resets.
	defer func() {
		cancel()
		if err := <-done; err != nil {
			t.Error(err)
		}
	}()

	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		err := api.db.Pool.QueryRow(t.Context(), "select state, attempts from jobs").Scan(&state, &attempts)
		if err != nil {
			t.Fatal(err)
		}
		if state == "completed" || state == "failed" {
			return state, attempts
		}
		if state == "pending" && attempts > 0 {
			// Test safety: business time moves past the retry backoff, which is at most a minute.
			clock.Advance(time.Minute)
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("notice job still %s after %d attempts", state, attempts)
	return state, attempts
}
