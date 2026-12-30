package worker

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	"github.com/tadoku/tadoku/services/tadoku-api/features/email"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

func TestBaseWorkerHousekeepingUsesAllTenants(t *testing.T) {
	t.Parallel()
	f, err := newWorkerFixture(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := f.Close(); err != nil {
			t.Error(err)
		}
	})

	if _, err := f.db.Exec(t.Context(), `
		insert into tenants (key, kind) values ('e2e/worker-0123abcd', 'test');

		insert into jobs (tenant, task_type, payload, state, created_at, completed_at)
		select
			key, 'leaderboard.invalidate_official.v1', '{"year":2026}'::jsonb, 'completed',
			now()-interval '1 year', now()-interval '1 year'
		from tenants
		where key in ('tadoku/prod', 'e2e/worker-0123abcd');

		insert into jobs (tenant, task_type, payload, state, failed_at)
		select key, 'leaderboard.invalidate_official.v1', '{"year":2026}'::jsonb, 'failed', now()
		from tenants
		where key in ('tadoku/prod', 'e2e/worker-0123abcd');

		insert into jobs (tenant, task_type, payload)
		select key, 'future.worker.v1', '{}'::jsonb
		from tenants
		where key in ('tadoku/prod', 'e2e/worker-0123abcd');`); err != nil {
		t.Fatal(err)
	}

	pool, tracer := tracedWorkerPool(t, f.dsn)
	registry := prometheus.NewRegistry()
	handlers, err := newRegistry(handle(
		func(context.Context, jobs.InvalidateOfficialLeaderboardV1) error { return nil },
		policy{Concurrency: 1, Timeout: time.Second, MaxAttempts: 3},
	))
	if err != nil {
		t.Fatal(err)
	}

	deps := workerDependencies(t, pool)
	application := &Application{runner: &runner{
		scope:           baseWorkerScope(t),
		queue:           deps.JobQueue,
		email:           deps.Email,
		identity:        deps.IdentityExpiry,
		oauth:           deps.OAuth,
		handlers:        handlers,
		logger:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		metrics:         NewMetrics(registry),
		concurrency:     1,
		shutdownTimeout: time.Second,
	}}

	startWorker(t, application)
	if err := waitFor(t.Context(), func() (bool, error) { return application.Ready(), nil }); err != nil {
		t.Fatal(err)
	}

	for _, name := range []string{"Claim", "CleanupCompleted", "Stats", "UnsupportedStats"} {
		observed := tracer.scopes(name)
		if len(observed) == 0 {
			t.Errorf("%s did not reach PostgreSQL", name)
		}
		for _, scope := range observed {
			if scope.key != (tenant.Key{}) || !scope.all {
				t.Errorf("%s scope = %+v; want only all-tenants", name, scope)
			}
		}
	}

	var completed int
	if err := f.db.QueryRow(t.Context(), `select count(*) from jobs where state='completed'`).Scan(&completed); err != nil {
		t.Fatal(err)
	}
	if completed != 0 {
		t.Errorf("expired completed jobs remaining = %d; want 0 across both tenants", completed)
	}

	families, err := registry.Gather()
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"tadoku_worker_failed_jobs", "tadoku_worker_unsupported_pending_jobs"} {
		found := false
		for _, family := range families {
			if family.GetName() == name {
				found = true
				if len(family.Metric) != 1 || family.Metric[0].GetGauge().GetValue() != 2 {
					t.Errorf("%s = %v; want 2 across both tenants", name, family.Metric)
				}
			}
		}
		if !found {
			t.Errorf("missing metric %s", name)
		}
	}
}

func TestWorkerCleansUpExpiredCompletedJobsAtStartup(t *testing.T) {
	t.Parallel()
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())
	f, fixtureErr := newWorkerFixture(tenantCtx)
	if fixtureErr != nil {
		t.Fatal(fixtureErr)
	}
	t.Cleanup(func() {
		if err := f.Close(); err != nil {
			t.Error(err)
		}
	})

	var id int64
	if err := f.db.QueryRow(tenantCtx, `
		insert into jobs (tenant, task_type, payload, state, created_at, completed_at)
		values ('tadoku/prod', $1, '{"year":2025}', 'completed', now() - interval '1 year', now() - interval '1 year')
		returning id`,
		string(jobs.LeaderboardInvalidateOfficialV1),
	).Scan(&id); err != nil {
		t.Fatal(err)
	}

	startWorker(t, f.runner(t, ignoreJob[jobs.InvalidateContestLeaderboardV1], time.Second))
	if err := waitFor(tenantCtx, func() (bool, error) {
		var exists bool
		err := f.db.QueryRow(tenantCtx, `select exists(select 1 from jobs where id = $1)`, id).Scan(&exists)
		return !exists, err
	}); err != nil {
		t.Fatal(err)
	}
}

func TestWorkerCleanupRetainsNinetyDaysAndFailures(t *testing.T) {
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())
	f, fixtureErr := newWorkerFixture(tenantCtx)
	if fixtureErr != nil {
		t.Fatal(fixtureErr)
	}
	t.Cleanup(func() {
		if err := f.Close(); err != nil {
			t.Error(err)
		}
	})

	runtime := &runner{
		scope:  baseWorkerScope(t),
		queue:  jobqueue.NewService(jobqueue.NewRepository(f.db)),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}

	now := time.Date(2026, time.May, 31, 12, 0, 0, 0, time.UTC)
	cutoff := now.Add(-90 * 24 * time.Hour)
	recent := cutoff
	old := cutoff.Add(-time.Microsecond)
	var recentID, oldID, failedID, replayID, pendingID, runningID int64

	for _, item := range []struct {
		id        *int64
		completed time.Time
	}{{&recentID, recent}, {&oldID, old}} {
		if err := f.db.QueryRow(tenantCtx, `
			insert into jobs (tenant, task_type, payload, state, created_at, completed_at)
			values ('tadoku/prod', $1, '{"year":2025}', 'completed', $2, $2)
			returning id`,
			string(jobs.LeaderboardInvalidateOfficialV1), item.completed,
		).Scan(item.id); err != nil {
			t.Fatal(err)
		}
	}

	if err := f.db.QueryRow(tenantCtx, `
		insert into jobs (tenant, task_type, payload, state, created_at, failed_at)
		values ('tadoku/prod', $1, '{"year":2025}', 'failed', $2, $2)
		returning id`,
		string(jobs.LeaderboardInvalidateOfficialV1), old,
	).Scan(&failedID); err != nil {
		t.Fatal(err)
	}

	if err := f.db.QueryRow(tenantCtx, `
		insert into jobs (
			tenant, task_type, payload, state, created_at, completed_at,
			replay_of_id, replay_actor, replay_reason
		)
		values ('tadoku/prod', $1, '{"year":2025}', 'completed', $2, $2, $3, 'retention-test', 'repaired')
		returning id`,
		string(jobs.LeaderboardInvalidateOfficialV1), old, failedID,
	).Scan(&replayID); err != nil {
		t.Fatal(err)
	}

	if _, err := f.db.Exec(tenantCtx, `
		insert into jobs (tenant, task_type, payload, state, created_at, completed_at)
		select 'tadoku/prod', $1, '{"year":2025}'::jsonb, 'completed', $2, $2
		from generate_series(1, 101)`,
		string(jobs.LeaderboardInvalidateOfficialV1), old,
	); err != nil {
		t.Fatal(err)
	}

	if err := f.db.QueryRow(tenantCtx, `
		insert into jobs (tenant, task_type, payload, created_at)
		values ('tadoku/prod', $1, '{"year":2025}', $2)
		returning id`,
		string(jobs.LeaderboardInvalidateOfficialV1), old,
	).Scan(&pendingID); err != nil {
		t.Fatal(err)
	}

	if err := f.db.QueryRow(tenantCtx, `
		insert into jobs (tenant, task_type, payload, state, created_at, claim_token, lease_expires_at)
		values ('tadoku/prod', $1, '{"year":2025}', 'running', $2, $3, now() + interval '1 hour')
		returning id`,
		string(jobs.LeaderboardInvalidateOfficialV1), old, uuid.New(),
	).Scan(&runningID); err != nil {
		t.Fatal(err)
	}

	timex.TheWorld(t, now, func() { runtime.cleanupCompleted(tenantCtx) })

	var expired int
	err := f.db.QueryRow(
		tenantCtx,
		`select count(*)
		from jobs
		where state = 'completed'
			and completed_at = $1
			and replay_of_id is null`,
		old,
	).Scan(&expired)
	if err != nil {
		t.Fatal(err)
	}
	if expired != 0 {
		t.Errorf("completed jobs remaining after batched cleanup = %d; want 0", expired)
	}

	for _, item := range []struct {
		name   string
		id     int64
		retain bool
	}{
		{"success at the cutoff", recentID, true},
		{"expired success", oldID, false},
		{"failed original", failedID, true},
		{"expired successful replay", replayID, true},
		{"pending job", pendingID, true},
		{"running job", runningID, true},
	} {
		var exists bool
		if err := f.db.QueryRow(tenantCtx, `select exists(select 1 from jobs where id = $1)`, item.id).Scan(&exists); err != nil {
			t.Fatal(err)
		}
		if exists != item.retain {
			t.Errorf("%s retained=%t; want %t", item.name, exists, item.retain)
		}
	}
}

type emailMaintenanceBatchKey struct{}

type emailMaintenanceTracer struct {
	cancelTenant string
	cancel       context.CancelFunc

	mu      sync.Mutex
	tenants []string
}

func (*emailMaintenanceTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	return ctx
}

func (*emailMaintenanceTracer) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func (tracer *emailMaintenanceTracer) TraceBatchStart(
	ctx context.Context,
	_ *pgx.Conn,
	data pgx.TraceBatchStartData,
) context.Context {
	for _, query := range data.Batch.QueuedQueries {
		if !strings.HasPrefix(query.SQL, "-- name: ReconcileFailures :") {
			continue
		}
		key, _ := tenant.FromContext(ctx)
		tracer.mu.Lock()
		tracer.tenants = append(tracer.tenants, key.String())
		tracer.mu.Unlock()
		if key.String() == tracer.cancelTenant {
			return context.WithValue(ctx, emailMaintenanceBatchKey{}, true)
		}
	}
	return ctx
}

func (*emailMaintenanceTracer) TraceBatchQuery(context.Context, *pgx.Conn, pgx.TraceBatchQueryData) {}

func (tracer *emailMaintenanceTracer) TraceBatchEnd(ctx context.Context, _ *pgx.Conn, _ pgx.TraceBatchEndData) {
	if ctx.Value(emailMaintenanceBatchKey{}) == nil {
		return
	}
	tracer.cancel()
}

func (tracer *emailMaintenanceTracer) seen() []string {
	tracer.mu.Lock()
	defer tracer.mu.Unlock()
	return append([]string(nil), tracer.tenants...)
}

func TestMaintainEmailsStopsAfterBoundedCancellation(t *testing.T) {
	t.Parallel()
	database, err := testpostgres.New(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := database.Close(); err != nil {
			t.Error(err)
		}
	})

	first := "e2e/maintain-a-0123abcd"
	second := "e2e/maintain-b-0123abcd"
	if _, err := database.Pool.Exec(t.Context(), `
		insert into tenants (key, kind)
		values
			($1, 'test'),
			($2, 'test')`, first, second); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	tracer := &emailMaintenanceTracer{cancelTenant: first, cancel: cancel}

	config := database.AppPool.Config()
	config.ConnConfig.Tracer = tracer
	pool, err := pgxpool.NewWithConfig(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)

	var logs bytes.Buffer
	runtime := &runner{
		scope:  baseWorkerScope(t),
		queue:  jobqueue.NewService(jobqueue.NewRepository(pool)),
		email:  email.NewService(email.NewRepository(pool), nil, nil),
		logger: slog.New(slog.NewJSONHandler(&logs, nil)),
	}

	runtime.maintainEmails(ctx, false)

	got := tracer.seen()
	if len(got) == 0 || got[0] != first {
		t.Fatalf("reconciled tenants = %v; want %s first", got, first)
	}
	if len(got) >= 3 {
		t.Fatalf("reconciled tenants = %v; want to stop before finishing %s and tadoku/prod", got, second)
	}
	for _, event := range decodeLogEvents(t, logs.Bytes()) {
		if event["level"] == "ERROR" {
			t.Errorf("unexpected error log after bounded cancellation: %v", event)
		}
	}
}

func TestMaintainEmailsOmitsCanceledTenantListError(t *testing.T) {
	t.Parallel()
	database, err := testpostgres.New(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := database.Close(); err != nil {
			t.Error(err)
		}
	})

	var logs bytes.Buffer
	runtime := &runner{
		scope:  baseWorkerScope(t),
		queue:  jobqueue.NewService(jobqueue.NewRepository(database.AppPool)),
		email:  email.NewService(email.NewRepository(database.AppPool), nil, nil),
		logger: slog.New(slog.NewJSONHandler(&logs, nil)),
	}

	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	runtime.maintainEmails(ctx, false)

	for _, event := range decodeLogEvents(t, logs.Bytes()) {
		if event["msg"] == "list email maintenance tenants" {
			t.Fatalf("logged canceled tenant list as error: %v", event)
		}
		if event["level"] == "ERROR" {
			t.Errorf("unexpected error log for canceled tenant list: %v", event)
		}
	}
}

func TestExpireCredentialsPurgesSignInsAfterTheCredentialPass(t *testing.T) {
	t.Parallel()
	f, err := newWorkerFixture(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := f.Close(); err != nil {
			t.Error(err)
		}
	})

	if _, err := f.db.Exec(t.Context(), `
		insert into tenants (key, kind) values ('e2e/purge-0123abcd', 'test');

		insert into users (tenant, id, display_name, created_at, updated_at)
		select key, '11111111-1111-4111-8111-111111111111', 'Reader', now(), now()
		from tenants
		where key in ('e2e/purge-0123abcd', 'tadoku/prod');

		insert into accounts (tenant, user_id, email, email_normalized, password_hash, created_at)
		select key, '11111111-1111-4111-8111-111111111111', 'reader@example.test', 'reader@example.test', 'hash', now()
		from tenants
		where key in ('e2e/purge-0123abcd', 'tadoku/prod');

		insert into sign_ins (tenant, user_id, signed_in_at, method, browser, os)
		select
			'e2e/purge-0123abcd', '11111111-1111-4111-8111-111111111111',
			now() - interval '100 days' - n * interval '1 second', 'password', 'other', 'other'
		from generate_series(1, 5001) as n;

		insert into sign_ins (tenant, user_id, signed_in_at, method, browser, os)
		values (
			'tadoku/prod', '11111111-1111-4111-8111-111111111111',
			now() - interval '100 days', 'password', 'other', 'other'
		);

		insert into sessions (tenant, token_hash, user_id, authenticated_at, expires_at, created_at)
		values (
			'tadoku/prod', 'expired', '11111111-1111-4111-8111-111111111111',
			now() - interval '2 days', now() - interval '1 day', now() - interval '2 days'
		);`); err != nil {
		t.Fatal(err)
	}

	lock, err := f.db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = lock.Rollback(context.Background()) }()
	if _, err := lock.Exec(t.Context(), `lock table sign_ins in share mode`); err != nil {
		t.Fatal(err)
	}

	runtime := &runner{
		scope:    baseWorkerScope(t),
		queue:    jobqueue.NewService(jobqueue.NewRepository(f.database.AppPool)),
		identity: identity.NewExpiry(identity.NewRepository(f.database.AppPool)),
		oauth:    oauth.NewService(oauth.NewRepository(f.database.AppPool), nil),
		logger:   slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	done := make(chan struct{})
	waitForPurge := func(phase string) {
		t.Helper()
		select {
		case <-done:
		case <-time.After(10 * time.Second):
			t.Fatalf("credential expiry and sign-in purge did not finish %s", phase)
		}
	}
	t.Cleanup(func() { waitForPurge("during cleanup") })
	go func() {
		defer close(done)
		runtime.expireCredentials(t.Context())
	}()

	err = waitFor(t.Context(), func() (bool, error) {
		var blocked bool
		err := f.db.QueryRow(t.Context(), `select exists (
			select 1
			from pg_locks as l
			join pg_stat_activity as a on a.pid = l.pid
			where l.database = (select oid from pg_database where datname = current_database())
				and l.relation = 'sign_ins'::regclass
				and not l.granted
				and a.wait_event_type = 'Lock'
			)`).Scan(&blocked)
		return blocked, err
	})
	if err != nil {
		t.Fatalf("tenant e2e/purge-0123abcd's sign-in purge never waited on the sign_ins lock: %v", err)
	}

	var sessions int
	if err := f.db.QueryRow(t.Context(), `select count(*) from sessions`).Scan(&sessions); err != nil {
		t.Fatal(err)
	}
	if sessions != 0 {
		t.Errorf("expired sessions remaining while the first sign-in purge waits = %d; want 0", sessions)
	}

	if err := lock.Rollback(t.Context()); err != nil {
		t.Fatal(err)
	}
	waitForPurge("after releasing the sign_ins lock")

	var backlog, prod int
	err = f.db.QueryRow(t.Context(), `select
			count(*) filter (where tenant = 'e2e/purge-0123abcd'),
			count(*) filter (where tenant = 'tadoku/prod')
		from sign_ins`).Scan(&backlog, &prod)
	if err != nil {
		t.Fatal(err)
	}
	if backlog != 1 || prod != 0 {
		t.Errorf(
			"old sign-ins left after one run: e2e/purge-0123abcd %d, tadoku/prod %d; want 1 (5,001 less a batch) and 0",
			backlog,
			prod,
		)
	}
}
