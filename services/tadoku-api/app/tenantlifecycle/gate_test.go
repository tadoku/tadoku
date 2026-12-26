package tenantlifecycle_test

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/app/tenantlifecycle"
	"github.com/tadoku/tadoku/services/tadoku-api/features/leaderboard"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/flipt"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/fliptmanagement"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/valkey"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testflipt"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testvalkey"
)

func TestGateReset(t *testing.T) {
	ctx := t.Context()
	db, err := testpostgres.New(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	raw, err := testvalkey.URL()
	if err != nil {
		t.Fatal(err)
	}
	client, err := valkey.Open(ctx, raw, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(client.Close)

	flags := testflipt.New()
	t.Cleanup(flags.Close)
	targets, err := flipt.NewTargets("local", "default", "test")
	if err != nil {
		t.Fatal(err)
	}
	manager, err := fliptmanagement.NewClient(fliptmanagement.Config{
		URL: flags.URL(), Targets: targets, HTTPClient: &http.Client{Timeout: time.Second},
	})
	if err != nil {
		t.Fatal(err)
	}
	app := tenantlifecycle.NewApplication(db.Pool, leaderboard.NewCache(client, time.Second), manager)
	features, err := fliptmanagement.ParseFeatures(strings.NewReader(`version: "1.6"
namespace:
  key: default
flags: []
segments: []
`))
	if err != nil {
		t.Fatal(err)
	}

	seedEveryTenantTable(t, db, "tadoku/prod")
	const first = "tadoku/webv3-gate-00000001"
	const outside = "tadoku/webv3-gate-00000007"
	for _, key := range []string{first, outside} {
		if _, err := db.Pool.Exec(ctx, "insert into tenants (key, kind) values ($1, 'test')", key); err != nil {
			t.Fatal(err)
		}
		seedEveryTenantTable(t, db, key)
	}
	for _, key := range []string{first, outside} {
		cacheKey := "tenant:" + key + ":identity:login:ip:fixture"
		if err := client.Do(ctx, client.B().Set().Key(cacheKey).Value("5").ExSeconds(60).Build()).Error(); err != nil {
			t.Fatal(err)
		}
	}
	assertGateDrain(t, app, db, features)

	interrupted := errors.New("seed interrupted")
	seed := func(ctx context.Context, key tenant.TestKey) error {
		const enqueue = "insert into jobs (tenant, task_type, payload) values ($1, 'fixture.gate.v1', '{}')"
		_, err := db.Pool.Exec(ctx, enqueue, key.String())
		return err
	}
	err = app.ResetWebv3Gate(ctx, features, func(ctx context.Context, key tenant.TestKey) error {
		if err := seed(ctx, key); err != nil {
			return err
		}
		return interrupted
	})
	if !errors.Is(err, interrupted) {
		t.Fatalf("reset hid an interrupted seed: %v", err)
	}
	if err := app.ResetWebv3Gate(ctx, features, seed); err != nil {
		t.Fatal(err)
	}

	var count int
	err = db.Pool.QueryRow(ctx, `select count(*)
		from tenants t
		where t.key ~ '^tadoku/webv3-gate-0000000[1-6]$'
		  and kind = 'test'
		  and (select count(*) from jobs j where j.tenant = t.key) = 1
		  and exists (select from jobs j where j.tenant = t.key and task_type = 'fixture.gate.v1')
		  and exists (select from tenant_overrides where tenant = t.key and component = 'tadoku-worker')`).Scan(&count)
	if err != nil || count != 6 {
		t.Fatalf("clean seeded tenants with isolated jobs: %d, err=%v", count, err)
	}
	for key, want := range map[string]int64{first: 0, outside: 1} {
		cacheKey := "tenant:" + key + ":identity:login:ip:fixture"
		got, err := client.Do(ctx, client.B().Exists().Key(cacheKey).Build()).AsInt64()
		if err != nil || got != want {
			t.Fatalf("counter for %s: got %d, want %d, err=%v", key, got, want, err)
		}
	}
	for _, key := range []string{"tadoku/prod", outside} {
		err := db.Pool.QueryRow(ctx, "select count(*) from jobs where tenant=$1", key).Scan(&count)
		if err != nil || count != 1 {
			t.Fatalf("unrelated jobs for %s: %d, err=%v", key, count, err)
		}
	}
}

func assertGateDrain(
	t *testing.T, app *tenantlifecycle.Application, db *testpostgres.Database, features []fliptmanagement.Resource,
) {
	t.Helper()
	ctx := t.Context()
	const first = "tadoku/webv3-gate-00000001"
	tag, err := db.Pool.Exec(ctx, `update jobs
		set state = 'running', attempts = 1, claim_token = gen_random_uuid(),
		    lease_expires_at = now() + interval '5 minutes'
		where tenant = $1`, first)
	if err != nil || tag.RowsAffected() != 1 {
		t.Fatalf("claim fixture: %v, %v", tag, err)
	}
	err = app.ResetWebv3Gate(ctx, features, func(context.Context, tenant.TestKey) error {
		t.Fatal("started seeding over a live worker")
		return nil
	})
	if err == nil || !strings.Contains(err.Error(), "active claim") {
		t.Fatalf("gate accepted live work: %v", err)
	}
	tag, err = db.Pool.Exec(ctx, "update jobs set lease_expires_at=now()-interval '1 minute' where tenant=$1", first)
	if err != nil || tag.RowsAffected() != 1 {
		t.Fatalf("reset touched the active claim: %v, %v", tag, err)
	}
}
