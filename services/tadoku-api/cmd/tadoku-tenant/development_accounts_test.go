package main

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"os"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/bazelbuild/rules_go/go/runfiles"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/tadoku/tadoku/services/tadoku-api/features/authz"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/fliptmanagement"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testflipt"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
	"golang.org/x/crypto/bcrypt"
)

const (
	developmentTenant      = "e2e/tokens-0123abcd"
	otherDevelopmentTenant = "e2e/other-0123abcd"
	developmentAdmin       = "edda0741-cf0c-4b71-a540-472c9726b1b5"
	developmentReader      = "0d141891-b6f8-4150-9d2f-6272d68b3db0"
)

func developmentDatabase(t *testing.T) *testpostgres.Database {
	t.Helper()

	db := accessTokenDatabase(t)
	name := "fixture_owner_" + uuid.NewString()
	role := pgx.Identifier{name}.Sanitize()
	_, err := db.Pool.Exec(t.Context(), "create role "+role+" login nosuperuser nobypassrls password 'fixture-only'")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, err := db.Pool.Exec(context.Background(), "reassign owned by "+role+" to postgres; drop role "+role)
		if err != nil {
			t.Error(err)
		}
	})
	for _, table := range []string{"tenants", "users", "accounts", "sessions", "permission_relationships"} {
		_, err := db.Pool.Exec(t.Context(), "alter table "+table+" owner to "+role)
		if err != nil {
			t.Fatal(err)
		}
	}

	var ownerBypasses bool
	err = db.Pool.QueryRow(t.Context(), `select not r.rolsuper and not r.rolbypassrls
		and c.relrowsecurity and not c.relforcerowsecurity
		from pg_class c
		join pg_roles r on r.oid = c.relowner
		where c.oid = 'accounts'::regclass
		  and r.rolname = $1`,
		name,
	).Scan(&ownerBypasses)
	if err != nil || !ownerBypasses {
		t.Fatalf("fixture must use a non-superuser relation owner bypassing RLS: %v", err)
	}
	t.Setenv("TENANT_POSTGRES_USER", name)
	t.Setenv("TENANT_POSTGRES_PASSWORD", "fixture-only")
	t.Setenv("TADOKU_DEV_ADMIN_PASSWORD", "tadoku")
	t.Setenv("TADOKU_DEV_READER_PASSWORD", "tadoku")
	developmentFlipt(t)

	return db
}

// developmentFlipt seeds both development tenants' Flipt namespaces from the development base's features file, as
// tadoku-tenant provision does before development-accounts runs, and points the command at them.
func developmentFlipt(t *testing.T) {
	t.Helper()

	path, err := runfiles.Rlocation("tadoku/k8s/dev/base/flipt/features.yaml")
	if err != nil {
		t.Fatal(err)
	}
	seed, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	features, err := fliptmanagement.ParseFeatures(bytes.NewReader(seed))
	if err != nil {
		t.Fatal(err)
	}
	fixture := testflipt.New()
	t.Cleanup(fixture.Close)
	t.Setenv("TENANT_FLIPT_MANAGEMENT_URL", fixture.URL())
	t.Setenv("TENANT_FLIPT_ENVIRONMENT", "test")
	management := developmentManagement(t)
	for _, raw := range []string{developmentTenant, otherDevelopmentTenant} {
		key, err := tenant.ParseTestTenant(raw)
		if err != nil {
			t.Fatal(err)
		}
		if err := management.ProvisionTestNamespace(t.Context(), key, features); err != nil {
			t.Fatal(err)
		}
	}
}

func developmentManagement(t *testing.T) *fliptmanagement.Client {
	t.Helper()

	client, err := fliptManagement(&http.Client{Timeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	return client
}

// assertOAuthAppsAccess checks the oauth-apps flag's access segment in the tenant's own Flipt namespace. An account
// that is not a fixture never has access.
func assertOAuthAppsAccess(t *testing.T, raw string, want bool) {
	t.Helper()

	key, err := tenant.ParseTestTenant(raw)
	if err != nil {
		t.Fatal(err)
	}
	management := developmentManagement(t)
	for id, want := range map[string]bool{
		developmentAdmin:                       want,
		developmentReader:                      want,
		"5f0c8a5e-7d1b-4c3a-9e2f-1a2b3c4d5e6f": false,
	} {
		state, err := management.GetNamedUserAccess(
			tenant.WithKey(t.Context(), key.Key()), oauthAppsAccess, uuid.MustParse(id))
		if err != nil || state.Enabled != want {
			t.Fatalf("oauth-apps access of %s in %s = %v (error=%v), want %v", id, raw, state.Enabled, err, want)
		}
	}
}

func developmentArgs(key string) []string {
	return []string{
		"development-accounts",
		"--tenant", key,
		"--admin-id", developmentAdmin,
		"--reader-id", developmentReader,
	}
}

func developmentSnapshot(t *testing.T, db *testpostgres.Database) []string {
	t.Helper()

	var out []string
	for _, table := range []string{"users", "accounts", "sessions", "permission_relationships"} {
		var rows string
		err := db.Pool.QueryRow(t.Context(),
			"select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text, '[]') from "+table+" t",
		).Scan(&rows)
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, rows)
	}
	return out
}

func assertDevelopmentFixtures(t *testing.T, db *testpostgres.Database, key, password string) {
	t.Helper()

	for _, fixture := range []struct{ id, email, name string }{
		{developmentAdmin, "dev@tadoku.app", "Dev Admin"},
		{developmentReader, "reader@tadoku.app", "Dev Reader"},
	} {
		var email, name, hash string
		err := db.Pool.QueryRow(t.Context(), `select a.email, u.display_name, a.password_hash
			from accounts a
			join users u on (u.tenant, u.id) = (a.tenant, a.user_id)
			where a.tenant = $1
			  and a.user_id = $2`,
			key,
			fixture.id,
		).Scan(&email, &name, &hash)
		if err != nil || email != fixture.email || name != fixture.name ||
			bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) != nil {
			t.Fatalf("native fixture %s in %s has wrong identity or password (error=%v)", fixture.name, key, err)
		}
	}
}

func assertDevelopmentAdmin(t *testing.T, db *testpostgres.Database, key string) {
	t.Helper()

	rows, err := db.Pool.Query(t.Context(), `select object_type || ':' || object_id || '#' || relation || '@'
		|| subject_type || ':' || subject_id
		from permission_relationships
		where tenant = $1
		order by 1`,
		key,
	)
	if err != nil {
		t.Fatal(err)
	}
	stored, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}

	want := []string{"app:root#admins@user:" + developmentAdmin}
	if !reflect.DeepEqual(stored, want) {
		t.Fatalf("relationships in %s = %q, want only Dev Admin as administrator %q", key, stored, want)
	}
}

func TestDevelopmentAccountsCommand(t *testing.T) {
	db := developmentDatabase(t)
	args := developmentArgs(developmentTenant)

	if err := run(t.Context(), args); err != nil {
		t.Fatalf("seed native development accounts: %v", err)
	}
	assertDevelopmentFixtures(t, db, developmentTenant, "tadoku")
	assertDevelopmentAdmin(t, db, developmentTenant)
	assertOAuthAppsAccess(t, developmentTenant, true)
	assertOAuthAppsAccess(t, otherDevelopmentTenant, false)
	before := developmentSnapshot(t, db)
	for range 2 {
		if err := run(t.Context(), args); err != nil {
			t.Fatal(err)
		}
	}
	if !reflect.DeepEqual(before, developmentSnapshot(t, db)) {
		t.Fatal("rerun changed existing users, accounts or sessions")
	}
	assertOAuthAppsAccess(t, developmentTenant, true)

	for _, blocked := range []string{"tadoku/prod", "e2e/missing-0123abcd"} {
		if err := run(t.Context(), developmentArgs(blocked)); err == nil {
			t.Fatalf("seed accepted %s", blocked)
		}
	}
	t.Setenv("TENANT_PRODUCTION", "true")
	if err := run(t.Context(), args); err == nil {
		t.Fatal("production accepted development fixtures")
	}
	if !reflect.DeepEqual(before, developmentSnapshot(t, db)) {
		t.Fatal("denied invocation changed data")
	}
}

func TestDevelopmentAccountsRefuseFliptSettings(t *testing.T) {
	db := developmentDatabase(t)
	fixtureURL := os.Getenv("TENANT_FLIPT_MANAGEMENT_URL")
	before := developmentSnapshot(t, db)
	cases := []struct {
		name, url, environment, refusal string
	}{
		{name: "missing URL", environment: "test"},
		{name: "production Flipt", url: "http://flipt.flipt.svc.cluster.local:8080", environment: "test",
			refusal: "development accounts require the development Flipt service or loopback"},
		{name: "lookalike host", url: "http://flipt.tdk-dev-flipt.example:8080", environment: "test",
			refusal: "development accounts require the development Flipt service or loopback"},
		{name: "service-token route", url: fixtureURL + "/flipt", environment: "test"},
		{name: "production environment", url: fixtureURL, environment: "production"},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			t.Setenv("TENANT_FLIPT_MANAGEMENT_URL", test.url)
			if test.url == "" {
				_ = os.Unsetenv("TENANT_FLIPT_MANAGEMENT_URL")
			}
			t.Setenv("TENANT_FLIPT_ENVIRONMENT", test.environment)
			err := run(t.Context(), developmentArgs(developmentTenant))
			if err == nil || (test.refusal != "" && err.Error() != test.refusal) {
				t.Fatalf("seed with %s: error = %v, want refusal %q", test.name, err, test.refusal)
			}
			if !reflect.DeepEqual(before, developmentSnapshot(t, db)) {
				t.Fatalf("seed with %s changed users, accounts or sessions", test.name)
			}
		})
	}
	assertOAuthAppsAccess(t, developmentTenant, false)
}

func TestDevelopmentAccountsOwnerIsolation(t *testing.T) {
	db := developmentDatabase(t)
	t.Setenv("TADOKU_DEV_ADMIN_PASSWORD", "other-branch-password")
	t.Setenv("TADOKU_DEV_READER_PASSWORD", "other-branch-password")
	if err := run(t.Context(), developmentArgs(otherDevelopmentTenant)); err != nil {
		t.Fatal(err)
	}
	otherBefore := developmentSnapshot(t, db)
	t.Setenv("TADOKU_DEV_ADMIN_PASSWORD", "tadoku")
	t.Setenv("TADOKU_DEV_READER_PASSWORD", "tadoku")

	if err := run(t.Context(), developmentArgs(developmentTenant)); err != nil {
		t.Fatalf("other tenant's changed password blocked a fresh target: %v", err)
	}
	assertDevelopmentFixtures(t, db, developmentTenant, "tadoku")
	assertDevelopmentFixtures(t, db, otherDevelopmentTenant, "other-branch-password")
	assertDevelopmentAdmin(t, db, developmentTenant)
	assertDevelopmentAdmin(t, db, otherDevelopmentTenant)
	_, err := db.Pool.Exec(t.Context(), "delete from tenants where key = $1", developmentTenant)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(otherBefore, developmentSnapshot(t, db)) {
		t.Fatal("target provisioning changed another tenant")
	}
}

func TestDevelopmentAccountsEmailCollision(t *testing.T) {
	for _, email := range []string{"dev@tadoku.app", "reader@tadoku.app"} {
		t.Run(email, func(t *testing.T) {
			db := developmentDatabase(t)
			if err := run(t.Context(), developmentArgs(otherDevelopmentTenant)); err != nil {
				t.Fatal(err)
			}
			id := uuid.NewString()
			_, err := db.Pool.Exec(t.Context(), `insert into users (tenant, id, display_name)
				values ($1, $2, 'Branch-owned user')`, developmentTenant, id)
			if err != nil {
				t.Fatal(err)
			}
			_, err = db.Pool.Exec(t.Context(), `insert into accounts
				(tenant, user_id, email, email_normalized, password_hash)
				values ($1, $2, $3, $3, 'branch-owned-hash')`, developmentTenant, id, email)
			if err != nil {
				t.Fatal(err)
			}
			before := developmentSnapshot(t, db)

			if err := run(t.Context(), developmentArgs(developmentTenant)); err == nil {
				t.Fatal("email held by another target UUID reported false success")
			}
			if !reflect.DeepEqual(before, developmentSnapshot(t, db)) {
				t.Fatal("failed fixture pair committed partial data")
			}
		})
	}
}

func TestDevelopmentAccountsPreserveBranchChanges(t *testing.T) {
	for _, partial := range []bool{false, true} {
		t.Run(map[bool]string{false: "both-existing", true: "one-missing"}[partial], func(t *testing.T) {
			db := developmentDatabase(t)
			if err := run(t.Context(), developmentArgs(developmentTenant)); err != nil {
				t.Fatal(err)
			}
			hash, err := bcrypt.GenerateFromPassword([]byte("branch-owned-password"), bcrypt.MinCost)
			if err != nil {
				t.Fatal(err)
			}
			_, err = db.Pool.Exec(t.Context(), `update accounts
				set email = 'changed@example.com', email_normalized = 'changed@example.com',
				password_hash = $1, state = 'inactive', updated_at = now() - interval '1 day'
				where tenant = $2
				  and user_id = $3`, string(hash), developmentTenant, developmentAdmin)
			if err != nil {
				t.Fatal(err)
			}
			_, err = db.Pool.Exec(t.Context(), `update users
				set display_name = 'Branch name', deleted_at = now(), deletion_locked_at = now()
				where tenant = $1
				  and id = $2`, developmentTenant, developmentAdmin)
			if err != nil {
				t.Fatal(err)
			}
			_, err = db.Pool.Exec(t.Context(), `insert into sessions
				(tenant, token_hash, user_id, authenticated_at, expires_at)
				values ($1, 'owned-session', $2, now(), now() + interval '1 day')`,
				developmentTenant, developmentAdmin)
			if err != nil {
				t.Fatal(err)
			}
			if partial {
				_, err = db.Pool.Exec(t.Context(), "delete from users where tenant = $1 and id = $2",
					developmentTenant, developmentReader)
				if err != nil {
					t.Fatal(err)
				}
			}
			before := developmentSnapshot(t, db)

			if err := run(t.Context(), developmentArgs(developmentTenant)); err != nil {
				t.Fatalf("branch changes blocked reseed: %v", err)
			}
			if partial {
				var count int
				err := db.Pool.QueryRow(t.Context(), "select count(*) from accounts where tenant = $1",
					developmentTenant).Scan(&count)
				if err != nil || count != 2 {
					t.Fatalf("missing sibling not initialized: count=%d error=%v", count, err)
				}
				_, err = db.Pool.Exec(t.Context(), "delete from users where tenant = $1 and id = $2",
					developmentTenant, developmentReader)
				if err != nil {
					t.Fatal(err)
				}
			}
			if !reflect.DeepEqual(before, developmentSnapshot(t, db)) {
				t.Fatal("reseed changed branch-owned metadata, credentials, state, timestamps or sessions")
			}
		})
	}
}

func TestDevelopmentAccountsSkipDeletedUser(t *testing.T) {
	db := developmentDatabase(t)
	args := developmentArgs(developmentTenant)
	if err := run(t.Context(), args); err != nil {
		t.Fatal(err)
	}
	_, err := db.Pool.Exec(t.Context(), `with deleted_account as (
			delete from accounts
			where tenant = $1
			  and user_id = $2::uuid
		), deleted_relationships as (
			delete from permission_relationships
			where tenant = $1
			  and subject_id = $2::text
		)
		update users
		set display_name = 'Deleted participant', deletion_locked_at = now(), deleted_at = now()
		where tenant = $1
		  and id = $2`,
		developmentTenant,
		developmentAdmin,
	)
	if err != nil {
		t.Fatal(err)
	}
	before := developmentSnapshot(t, db)

	err = run(t.Context(), args)

	if err != nil {
		t.Fatalf("reseed after Dev Admin's deletion: %v", err)
	}
	if !reflect.DeepEqual(before, developmentSnapshot(t, db)) {
		t.Fatal("reseed recreated an account or grant for the deleted Dev Admin")
	}
}

func TestDevelopmentAccountsConcurrentSeed(t *testing.T) {
	db := developmentDatabase(t)
	var wg sync.WaitGroup
	results := make(chan error, 4)
	for range 4 {
		wg.Go(func() { results <- run(t.Context(), developmentArgs(developmentTenant)) })
	}
	wg.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Fatal(err)
		}
	}
	assertDevelopmentFixtures(t, db, developmentTenant, "tadoku")
	assertDevelopmentAdmin(t, db, developmentTenant)
	var count int
	err := db.Pool.QueryRow(t.Context(), "select count(*) from accounts where tenant = $1",
		developmentTenant).Scan(&count)
	if err != nil || count != 2 {
		t.Fatalf("concurrent seeds: accounts=%d error=%v", count, err)
	}
	assertOAuthAppsAccess(t, developmentTenant, true)
}

func TestDevelopmentAccountsRefuseConcurrentBan(t *testing.T) {
	db := developmentDatabase(t)
	args := developmentArgs(developmentTenant)
	if err := run(t.Context(), args); err != nil {
		t.Fatal(err)
	}
	_, err := db.Pool.Exec(t.Context(), `delete from permission_relationships
		where tenant = $1
		  and relation = 'admins'
		  and subject_id = $2`,
		developmentTenant,
		developmentAdmin,
	)
	if err != nil {
		t.Fatal(err)
	}

	ban, err := db.Pool.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = ban.Rollback(context.Background()) }()
	var holder int32
	err = ban.QueryRow(t.Context(), `select pg_backend_pid() from users where tenant = $1 and id = $2 for update`,
		developmentTenant,
		developmentAdmin,
	).Scan(&holder)
	if err != nil {
		t.Fatal(err)
	}
	_, err = ban.Exec(t.Context(), `insert into permission_relationships
		(tenant, object_type, object_id, relation, subject_type, subject_id)
		values ($1, 'app', 'root', 'banned', 'user', $2)`,
		developmentTenant,
		developmentAdmin,
	)
	if err != nil {
		t.Fatal(err)
	}

	done := make(chan error, 1)
	go func() { done <- run(t.Context(), args) }()
	finished, result := waitForBlockedOrDone(t, db, holder, done)
	if err := ban.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}
	if !finished {
		result = <-done
	}

	if !errors.Is(result, authz.ErrBannedUser) {
		t.Errorf("seed during a ban: error = %v, want %v", result, authz.ErrBannedUser)
	}
	var relations []string
	err = db.Pool.QueryRow(t.Context(), `select coalesce(array_agg(relation order by relation), '{}')
		from permission_relationships
		where tenant = $1
		  and subject_id = $2`,
		developmentTenant,
		developmentAdmin,
	).Scan(&relations)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(relations, []string{"banned"}) {
		t.Errorf("Dev Admin relations after a seed during a ban = %q, want only banned", relations)
	}
}

func TestDevelopmentAccountsBanIsPerTenant(t *testing.T) {
	db := developmentDatabase(t)
	for _, key := range []string{otherDevelopmentTenant, developmentTenant} {
		if err := run(t.Context(), developmentArgs(key)); err != nil {
			t.Fatal(err)
		}
	}
	ban := func(key string) {
		t.Helper()
		_, err := db.Pool.Exec(t.Context(), `update permission_relationships
			set relation = 'banned'
			where tenant = $1
			  and relation = 'admins'
			  and subject_id = $2`,
			key,
			developmentAdmin,
		)
		if err != nil {
			t.Fatal(err)
		}
	}
	ban(otherDevelopmentTenant)
	_, err := db.Pool.Exec(t.Context(), `delete from permission_relationships where tenant = $1`, developmentTenant)
	if err != nil {
		t.Fatal(err)
	}

	if err := run(t.Context(), developmentArgs(developmentTenant)); err != nil {
		t.Fatalf("ban in %s refused provisioning %s: %v", otherDevelopmentTenant, developmentTenant, err)
	}
	assertDevelopmentAdmin(t, db, developmentTenant)

	ban(developmentTenant)
	err = run(t.Context(), developmentArgs(developmentTenant))
	if !errors.Is(err, authz.ErrBannedUser) {
		t.Errorf("seed with a ban in %s: error = %v, want %v", developmentTenant, err, authz.ErrBannedUser)
	}
}

func waitForBlockedOrDone(t *testing.T, db *testpostgres.Database, holder int32, done <-chan error) (bool, error) {
	t.Helper()

	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		select {
		case err := <-done:
			return true, err
		default:
		}

		var blocked bool
		err := db.Pool.QueryRow(
			t.Context(),
			`select exists (select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid)))`,
			holder,
		).Scan(&blocked)
		if err != nil {
			t.Fatal(err)
		}
		if blocked {
			return false, nil
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("seed neither finished nor waited for the held users row lock")
	return false, nil
}

func TestDevelopmentAccountsCanonicalAge(t *testing.T) {
	db := developmentDatabase(t)
	_, err := db.Pool.Exec(t.Context(), `insert into users (tenant, id, display_name, created_at)
		values ('tadoku/prod', $1, 'Dev Reader', now() - interval '2 months')`, developmentReader)
	if err != nil {
		t.Fatal(err)
	}

	if err := run(t.Context(), developmentArgs(developmentTenant)); err != nil {
		t.Fatal(err)
	}
	var sameAge bool
	err = db.Pool.QueryRow(t.Context(), `select a.created_at = canonical.created_at at time zone 'UTC'
		and a.created_at < now() - interval '1 month'
		from accounts a
		join users canonical on canonical.tenant = 'tadoku/prod'
		  and canonical.id = a.user_id
		where a.tenant = $1
		  and a.user_id = $2`, developmentTenant, developmentReader).Scan(&sameAge)
	if err != nil || !sameAge {
		t.Fatalf("new branch reader lost canonical fixture age: %v", err)
	}
}
