package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

func TestAwaitWorkerReceivesDoneExactlyOnce(t *testing.T) {
	t.Run("nil worker result does not hang", func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		workerDone := make(chan error, 1)
		workerDone <- nil
		serverErrors := make(chan error, 1)
		canceled := false

		done := make(chan error, 1)
		go func() {
			done <- awaitWorker(ctx, workerDone, serverErrors, func() { canceled = true })
		}()

		select {
		case err := <-done:
			if err != nil {
				t.Fatalf("awaitWorker() = %v, want nil", err)
			}
			if !canceled {
				t.Fatal("cancelWork was not called")
			}
		case <-time.After(time.Second):
			t.Fatal("awaitWorker hung after receiving a nil worker result")
		}
	})

	t.Run("scope error exits with that error", func(t *testing.T) {
		scopeErr := errors.New("worker requires a queue scope")
		workerDone := make(chan error, 1)
		workerDone <- scopeErr
		serverErrors := make(chan error, 1)

		done := make(chan error, 1)
		go func() {
			done <- awaitWorker(t.Context(), workerDone, serverErrors, func() {})
		}()

		select {
		case err := <-done:
			if !errors.Is(err, scopeErr) {
				t.Fatalf("awaitWorker() = %v, want %v", err, scopeErr)
			}
		case <-time.After(time.Second):
			t.Fatal("awaitWorker hung after a scope error")
		}
	})

	t.Run("signal then nil worker result succeeds", func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		workerDone := make(chan error, 1)
		serverErrors := make(chan error, 1)
		canceled := make(chan struct{})

		done := make(chan error, 1)
		go func() {
			done <- awaitWorker(ctx, workerDone, serverErrors, func() { close(canceled) })
		}()

		cancel()
		select {
		case <-canceled:
		case <-time.After(time.Second):
			t.Fatal("cancelWork was not called after signal")
		}
		workerDone <- nil

		select {
		case err := <-done:
			if err != nil {
				t.Fatalf("awaitWorker() = %v, want nil after signal shutdown", err)
			}
		case <-time.After(time.Second):
			t.Fatal("awaitWorker hung waiting for worker after signal")
		}
	})
}

func workerTestDatabase(t *testing.T) *testpostgres.Database {
	t.Helper()
	db, err := testpostgres.New(t.Context())
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})

	app := db.AppPool.Config().ConnConfig
	t.Setenv("WORKER_POSTGRES_HOST", app.Host)
	t.Setenv("WORKER_POSTGRES_PORT", fmt.Sprint(app.Port))
	t.Setenv("WORKER_POSTGRES_DATABASE", app.Database)
	t.Setenv("WORKER_POSTGRES_USER", app.User)
	t.Setenv("WORKER_POSTGRES_PASSWORD", app.Password)
	t.Setenv("WORKER_POSTGRES_SSLMODE", "disable")
	t.Setenv("WORKER_EMAIL_RENDERER_URL", "http://127.0.0.1:8080")
	return db
}

func TestReplayCommandCreatesLinkedJob(t *testing.T) {
	db := workerTestDatabase(t)

	var failedID int64
	err := db.Pool.QueryRow(t.Context(), `insert into jobs (tenant, task_type, payload, state, attempts, failed_at, last_error)
		values (
			'tadoku/prod', 'leaderboard.invalidate_official.v1', '{"year":2025}', 'failed', 5, now(), 'handler_error'
		)
		returning id`).Scan(&failedID)
	if err != nil {
		t.Fatal(err)
	}

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	args := []string{
		"--tenant", "tadoku/prod",
		"--id", fmt.Sprint(failedID),
		"--actor", "operator@example.test",
		"--reason", "provider restored",
	}
	if err := replay(t.Context(), args, logger); err != nil {
		t.Fatal(err)
	}

	var originalState, replayState, actor, reason string
	err = db.Pool.QueryRow(t.Context(), `select original.state, replay.state, replay.replay_actor, replay.replay_reason
		from jobs original
		join jobs replay on replay.replay_of_id = original.id
		where original.id = $1`, failedID).
		Scan(&originalState, &replayState, &actor, &reason)
	if err != nil {
		t.Fatal(err)
	}

	if originalState != "failed" || replayState != "pending" || actor != "operator@example.test" || reason != "provider restored" {
		t.Errorf("replay state: original=%q replay=%q actor=%q reason=%q", originalState, replayState, actor, reason)
	}

	missingActor := []string{"--tenant", "tadoku/prod", "--id", fmt.Sprint(failedID), "--reason", "missing actor"}
	if err := replay(context.Background(), missingActor, logger); err == nil {
		t.Error("replay accepted a missing actor")
	}
}

func TestReplayCommandReplaysOnlyInSelectedTenant(t *testing.T) {
	db := workerTestDatabase(t)

	const (
		jobTenant    = "e2e/replay-0123abcd"
		otherTenant  = "e2e/other-0123abcd"
		absentTenant = "e2e/absent-0123abcd"
	)
	_, err := db.Pool.Exec(
		t.Context(),
		`insert into tenants (key, kind)
		values
			($1, 'test'),
			($2, 'test')`,
		jobTenant,
		otherTenant,
	)
	if err != nil {
		t.Fatal(err)
	}

	var failedID int64
	err = db.Pool.QueryRow(
		t.Context(),
		`insert into jobs (tenant, task_type, payload, state, attempts, failed_at, last_error)
		values ($1, 'leaderboard.invalidate_official.v1', '{"year":2025}', 'failed', 5, now(), 'handler_error')
		returning id`,
		jobTenant,
	).Scan(&failedID)
	if err != nil {
		t.Fatal(err)
	}

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	jobArgs := []string{
		"--id", fmt.Sprint(failedID),
		"--actor", "  operator@example.test ",
		"--reason", " provider restored  ",
	}
	for _, tc := range []struct {
		name   string
		tenant []string
		want   string
	}{
		{"missing tenant", nil, "--tenant: tenant key"},
		{"malformed tenant", []string{"--tenant", "Tadoku/Prod"}, "--tenant: tenant key"},
		{"production tenant", []string{"--tenant", "tadoku/prod"}, "tenant tadoku/prod: job is not failed"},
		{"other test tenant", []string{"--tenant", otherTenant}, "tenant " + otherTenant + ": job is not failed"},
		{"unregistered tenant", []string{"--tenant", absentTenant}, "tenant " + absentTenant + ": job is not failed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := replay(t.Context(), append(tc.tenant, jobArgs...), logger)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("replay error = %v, want %q", err, tc.want)
			}

			var jobs int
			err = db.Pool.QueryRow(t.Context(), "select count(*) from jobs").Scan(&jobs)
			if err != nil || jobs != 1 {
				t.Fatalf("rejected replay changed jobs: count=%d error=%v", jobs, err)
			}
		})
	}

	if err := replay(t.Context(), append([]string{"--tenant", jobTenant}, jobArgs...), logger); err != nil {
		t.Fatal(err)
	}

	var originalState, replayTenant, replayState, taskType, payload, actor, reason string
	err = db.Pool.QueryRow(t.Context(), `select original.state, replay.tenant, replay.state, replay.task_type,
			replay.payload::text, replay.replay_actor, replay.replay_reason
		from jobs original
		join jobs replay on replay.replay_of_id = original.id
		where original.id = $1`,
		failedID,
	).Scan(&originalState, &replayTenant, &replayState, &taskType, &payload, &actor, &reason)
	if err != nil {
		t.Fatal(err)
	}

	got := []string{originalState, replayTenant, replayState, taskType, payload, actor, reason}
	want := []string{
		"failed",
		jobTenant,
		"pending",
		"leaderboard.invalidate_official.v1",
		`{"year": 2025}`,
		"operator@example.test",
		"provider restored",
	}
	if !slices.Equal(got, want) {
		t.Errorf("replayed job = %q, want %q", got, want)
	}
}

func TestLoadConfigRejectsInvalidWorkerSettings(t *testing.T) {
	t.Setenv("WORKER_BRANCH", "")
	t.Setenv("WORKER_COMPONENT", "tadoku-worker")
	t.Setenv("WORKER_POSTGRES_HOST", "127.0.0.1")
	t.Setenv("WORKER_POSTGRES_DATABASE", "postgres")
	t.Setenv("WORKER_POSTGRES_USER", "postgres")
	t.Setenv("WORKER_POSTGRES_PASSWORD", "postgres")
	t.Setenv("WORKER_POSTGRES_SSLMODE", "disable")
	t.Setenv("WORKER_EMAIL_RENDERER_URL", "http://127.0.0.1:8080")

	for _, tc := range []struct {
		name  string
		key   string
		value string
		field string
	}{
		{"zero concurrency", "WORKER_CONCURRENCY", "0", "Concurrency"},
		{"negative concurrency", "WORKER_CONCURRENCY", "-1", "Concurrency"},
		{"malformed concurrency", "WORKER_CONCURRENCY", "invalid", "WORKER_CONCURRENCY"},
		{"zero port", "WORKER_PORT", "0", "Port"},
		{"negative port", "WORKER_PORT", "-1", "Port"},
		{"port above maximum", "WORKER_PORT", "65536", "Port"},
		{"zero metrics port", "WORKER_METRICS_PORT", "0", "MetricsPort"},
		{"negative metrics port", "WORKER_METRICS_PORT", "-1", "MetricsPort"},
		{"metrics port above maximum", "WORKER_METRICS_PORT", "65536", "MetricsPort"},
		{"zero postgres connections", "WORKER_POSTGRES_MAX_CONNECTIONS", "0", "PostgresMaxConnections"},
		{"negative postgres connections", "WORKER_POSTGRES_MAX_CONNECTIONS", "-1", "PostgresMaxConnections"},
		{"postgres connections above maximum", "WORKER_POSTGRES_MAX_CONNECTIONS", "33", "PostgresMaxConnections"},
		{"zero dial timeout", "WORKER_DIAL_TIMEOUT", "0s", "DialTimeout"},
		{"negative dial timeout", "WORKER_DIAL_TIMEOUT", "-1s", "DialTimeout"},
		{"zero shutdown timeout", "WORKER_SHUTDOWN_TIMEOUT", "0s", "ShutdownTimeout"},
		{"negative shutdown timeout", "WORKER_SHUTDOWN_TIMEOUT", "-1s", "ShutdownTimeout"},
		{"malformed shutdown timeout", "WORKER_SHUTDOWN_TIMEOUT", "invalid", "WORKER_SHUTDOWN_TIMEOUT"},
		{"invalid component", "WORKER_COMPONENT", "bad/component", "WORKER_COMPONENT"},
		{"empty component", "WORKER_COMPONENT", "", "WORKER_COMPONENT"},
		{"invalid branch", "WORKER_BRANCH", "INVALID", "WORKER_BRANCH"},
		{"unqualified branch", "WORKER_BRANCH", "tadoku", "WORKER_BRANCH"},
		{"production branch", "WORKER_BRANCH", "tadoku/prod", "WORKER_BRANCH"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(tc.key, tc.value)
			_, err := loadConfig()
			if err == nil || !strings.Contains(err.Error(), tc.field) {
				t.Fatalf("loadConfig() error = %v, want rejection of %s", err, tc.key)
			}
		})
	}

	t.Run("no renderer URL", func(t *testing.T) {
		t.Setenv("WORKER_EMAIL_RENDERER_URL", "")
		if err := os.Unsetenv("WORKER_EMAIL_RENDERER_URL"); err != nil {
			t.Fatal(err)
		}

		_, err := loadConfig()

		if err == nil || !strings.Contains(err.Error(), "RENDERER_URL") {
			t.Errorf("loadConfig() error = %v, want WORKER_EMAIL_RENDERER_URL required", err)
		}
	})

	t.Run("equal ports", func(t *testing.T) {
		t.Setenv("WORKER_PORT", "8000")
		t.Setenv("WORKER_METRICS_PORT", "8000")

		_, err := loadConfig()

		if err == nil || !strings.Contains(err.Error(), "Port and MetricsPort must differ") {
			t.Errorf("equal ports error=%v, want rejection", err)
		}
	})
}

func TestEmailRendererRejectsAnEmptyURLBeforeStartup(t *testing.T) {
	renderer, err := (emailConfig{RendererTimeout: time.Second}).renderer()
	if err == nil || !strings.Contains(err.Error(), "WORKER_EMAIL_RENDERER_URL") || renderer != nil {
		t.Errorf("renderer() with an empty URL = %v, %v; want an error, so run() stops before the worker starts",
			renderer,
			err,
		)
	}
}

func TestEmailPasswordIsSecret(t *testing.T) {
	const sentinel = "smtp-sentinel-password"

	t.Setenv("WORKER_BRANCH", "")
	t.Setenv("WORKER_COMPONENT", "tadoku-worker")
	t.Setenv("WORKER_POSTGRES_HOST", "127.0.0.1")
	t.Setenv("WORKER_POSTGRES_DATABASE", "postgres")
	t.Setenv("WORKER_POSTGRES_USER", "postgres")
	t.Setenv("WORKER_POSTGRES_PASSWORD", "postgres")
	t.Setenv("WORKER_POSTGRES_SSLMODE", "disable")
	t.Setenv("WORKER_EMAIL_RENDERER_URL", "http://127.0.0.1:8080")
	t.Setenv("WORKER_EMAIL_PASSWORD", sentinel)

	cfg, err := loadConfig()
	if err != nil {
		t.Fatal(err)
	}

	for _, verb := range []string{"%v", "%+v"} {
		out := fmt.Sprintf(verb, cfg)
		if strings.Contains(out, sentinel) {
			t.Errorf("config formatted with %s exposed the email password: %s", verb, out)
		}
		if !strings.Contains(out, "[REDACTED]") {
			t.Errorf("config formatted with %s missing [REDACTED]: %s", verb, out)
		}
	}
	if got := cfg.Email.Password.Reveal(); got != sentinel {
		t.Errorf("Reveal() = %q, want %q", got, sentinel)
	}

	sender, err := emailConfig{
		Enabled:       true,
		Address:       "127.0.0.1:587",
		Username:      "smtp-user",
		Password:      postgresconfig.NewSecret(sentinel),
		Sender:        "no-reply@tadoku.app",
		SourceARN:     "arn:source",
		FromARN:       "arn:from",
		ReturnPathARN: "arn:return",
		Timeout:       time.Second,
	}.sender()
	if err != nil {
		t.Fatal(err)
	}
	got := reflect.ValueOf(sender).Elem().FieldByName("config").FieldByName("Password").FieldByName("value").String()
	if got != sentinel {
		t.Errorf("smtp config password = %q, want %q", got, sentinel)
	}
}

func TestLoadConfigWorkerSettings(t *testing.T) {
	t.Setenv("WORKER_BRANCH", "")
	t.Setenv("WORKER_COMPONENT", "tadoku-worker")
	t.Setenv("WORKER_POSTGRES_HOST", "127.0.0.1")
	t.Setenv("WORKER_POSTGRES_DATABASE", "postgres")
	t.Setenv("WORKER_POSTGRES_USER", "postgres")
	t.Setenv("WORKER_POSTGRES_PASSWORD", "postgres")
	t.Setenv("WORKER_POSTGRES_SSLMODE", "disable")
	t.Setenv("WORKER_EMAIL_RENDERER_URL", "http://127.0.0.1:8080")

	t.Run("defaults", func(t *testing.T) {
		t.Setenv("WORKER_COMPONENT", "")
		if err := os.Unsetenv("WORKER_COMPONENT"); err != nil {
			t.Fatal(err)
		}

		cfg, err := loadConfig()
		if err != nil {
			t.Fatal(err)
		}
		if cfg.Component != "tadoku-worker" {
			t.Errorf("default component=%q; want tadoku-worker", cfg.Component)
		}
		if cfg.Concurrency != 4 || cfg.ShutdownTimeout != 15*time.Second {
			t.Errorf("worker settings = (%d, %s), want (4, 15s)", cfg.Concurrency, cfg.ShutdownTimeout)
		}
		base, err := jobqueue.AllTenantsExcept("tadoku-worker")
		if err != nil {
			t.Fatal(err)
		}
		if len(cfg.scopes) != 1 || cfg.scopes[0] != base {
			t.Errorf("empty WORKER_BRANCH scope = %+v, want every tenant except tadoku-worker overrides", cfg.scopes)
		}
		if sender, err := cfg.Email.sender(); err != nil || sender != nil {
			t.Errorf("default email sender = %v, %v; want it disabled unless WORKER_EMAIL_ENABLED=true", sender, err)
		}
	})

	t.Run("explicit settings", func(t *testing.T) {
		t.Setenv("WORKER_COMPONENT", "leaderboard-worker")
		t.Setenv("WORKER_CONCURRENCY", "7")
		t.Setenv("WORKER_SHUTDOWN_TIMEOUT", "3s")
		cfg, err := loadConfig()
		if err != nil {
			t.Fatal(err)
		}
		if cfg.Component != "leaderboard-worker" {
			t.Errorf("explicit component=%q; want leaderboard-worker", cfg.Component)
		}
		if cfg.Concurrency != 7 || cfg.ShutdownTimeout != 3*time.Second {
			t.Errorf("worker settings = (%d, %s), want (7, 3s)", cfg.Concurrency, cfg.ShutdownTimeout)
		}
	})

	t.Run("valid branch", func(t *testing.T) {
		t.Setenv("WORKER_BRANCH", "e2e/worker-0123abcd")
		cfg, err := loadConfig()
		if err != nil {
			t.Fatalf("loadConfig rejected a valid branch: %v", err)
		}
		key, err := tenant.Parse("e2e/worker-0123abcd")
		if err != nil {
			t.Fatal(err)
		}
		branch, err := jobqueue.OnlyTenant(key)
		if err != nil {
			t.Fatal(err)
		}
		if len(cfg.scopes) != 1 || cfg.scopes[0] != branch {
			t.Errorf("WORKER_BRANCH scope = %+v, want only tenant %s", cfg.scopes, key)
		}
	})
}

func TestHelpListsTheEnvironmentVariables(t *testing.T) {
	if os.Getenv("TADOKU_WORKER_HELP_HELPER") == "1" {
		os.Args = []string{"tadoku-worker", "--help"}
		main()
		return
	}

	cmd := exec.Command(os.Args[0], "-test.run=^TestHelpListsTheEnvironmentVariables$")
	cmd.Env = []string{"TADOKU_WORKER_HELP_HELPER=1"}
	output, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("help error=%v output=%s", err, output)
	}
	for _, want := range []string{"WORKER_CONCURRENCY", "WORKER_EMAIL_ENABLED", "WORKER_POSTGRES_SSLMODE", "replay"} {
		if !strings.Contains(string(output), want) {
			t.Errorf("help output lacks %s:\n%s", want, output)
		}
	}
}
