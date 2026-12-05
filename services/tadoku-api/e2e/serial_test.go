package e2e_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v4"
	"github.com/jackc/pgx/v5"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

var (
	databaseResets    atomic.Int64
	liveScenarios     atomic.Int64
	parallelScenarios atomic.Int64
	inFlight          atomic.Int64
)

type scenarioRequestKey struct{}

// atFixtureInstant runs fn with business time fixed process-wide at the fixture instant; see theWorld.
func atFixtureInstant(t testing.TB, fn func()) {
	t.Helper()
	theWorld(t, fixtureInstant, fn)
}

// theWorld is timex.TheWorld for E2E tests. It fails a test that holds a scenario, which moves time with s.clock, and
// a scope that ends, even through t.Fatal, while a request it sent through the shared router is still in flight.
func theWorld(t testing.TB, instant time.Time, fn func()) {
	t.Helper()
	if liveScenarios.Load() != 0 {
		t.Fatalf("move scenario time with s.clock, never timex.TheWorld")
	}
	timex.TheWorld(t, instant, func() {
		defer func() {
			if requests := inFlight.Load(); requests != 0 {
				t.Errorf(
					"%d requests are still in flight as the TheWorld scope returns; release and await them first",
					requests,
				)
			}
		}()
		fn()
	})
}

func fixtureTime() time.Time { return fixtureInstant }

// withJWTTime makes the JWT middleware verify tokens at now until t ends, for a test whose tokens are signed at
// another time than the fixtures, and then restores the fixture instant runTests sets.
func withJWTTime(t testing.TB, now func() time.Time) {
	t.Helper()
	serialtest.Require(t, "jwt.TimeFunc")
	jwt.TimeFunc = now
	t.Cleanup(func() { jwt.TimeFunc = fixtureTime })
}

// sharedRouter counts the requests the shared test router serves and, while a parallel scenario is live, refuses a
// request that does not come from a scenario: a parallel test sends every request through its own scenario.
type sharedRouter struct{ next http.Handler }

func (router sharedRouter) ServeHTTP(response http.ResponseWriter, request *http.Request) {
	inFlight.Add(1)
	defer inFlight.Add(-1)
	if parallelScenarios.Load() != 0 && request.Context().Value(scenarioRequestKey{}) == nil {
		http.Error(
			response,
			"E2E guard: a parallel test sent a request outside its scenario; use s.serve",
			http.StatusInternalServerError,
		)
		return
	}
	router.next.ServeHTTP(response, request)
}

// enterScenario counts the scenario as live until t ends, and as a parallel scenario when t or a parent runs in
// parallel. A parallel top-level test runs only after every serial top-level test returned, so the first one checks
// that those tests left the process-wide fixtures at their baseline; runTests checks it again after the run, which
// covers filtered runs and parallel tests whose scenarios live in subtests.
func enterScenario(t testing.TB) {
	t.Helper()
	liveScenarios.Add(1)
	t.Cleanup(func() { liveScenarios.Add(-1) })
	if !runsInParallel(t) {
		return
	}
	parallelScenarios.Add(1)
	t.Cleanup(func() { parallelScenarios.Add(-1) })
	if strings.Contains(t.Name(), "/") {
		return
	}
	if err := parallelBaseline(); err != nil {
		t.Fatal(err)
	}
}

// runsInParallel reports whether t or a parent called t.Parallel; t.Setenv refuses exactly those tests.
func runsInParallel(t testing.TB) (parallel bool) {
	defer func() { parallel = recover() != nil }()
	t.Setenv("TADOKU_SERIAL_TEST", "scenario")
	return false
}

var parallelBaseline = sync.OnceValue(func() error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return leftoverSharedState(ctx)
})

var migrationSchema []string

// schemaObjects lists the public schema's functions with a hash of their bodies, triggers with their enabled state,
// constraints and row security policies with a hash of their definitions, table columns with their type, nullability
// and default, and each table's row security settings, in order, so a fault that adds, replaces, disables or drops
// one of them shows up.
func schemaObjects(ctx context.Context) ([]string, error) {
	var objects []string
	err := api.db.Pool.QueryRow(ctx, `select coalesce(array_agg(object order by object), '{}')
		from (
			select 'function ' || p.oid::regprocedure::text || ' ' || md5(p.prosrc) as object
			from pg_proc p
			where p.pronamespace = 'public'::regnamespace
			union all
			select 'trigger ' || t.tgname || ' on ' || t.tgrelid::regclass::text || ' enabled ' || t.tgenabled::text
			from pg_trigger t
			join pg_class c on c.oid = t.tgrelid
			where not t.tgisinternal
				and c.relnamespace = 'public'::regnamespace
			union all
			select 'constraint ' || c.conname || ' on ' || c.conrelid::regclass::text || ' '
				|| md5(pg_get_constraintdef(c.oid))
			from pg_constraint c
			where c.connamespace = 'public'::regnamespace
			union all
			select 'policy ' || p.polname || ' on ' || p.polrelid::regclass::text || ' '
				|| md5(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' '
					|| coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''))
			from pg_policy p
			join pg_class c on c.oid = p.polrelid
			where c.relnamespace = 'public'::regnamespace
			union all
			select 'column ' || c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
				|| case
					when a.attnotnull then ' not null'
					else ''
				end
				|| coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '')
			from pg_attribute a
			join pg_class c on c.oid = a.attrelid
			left join pg_attrdef d on d.adrelid = a.attrelid
				and d.adnum = a.attnum
			where c.relnamespace = 'public'::regnamespace
				and c.relkind in ('r', 'p')
				and a.attnum > 0
				and not a.attisdropped
			union all
			select 'table ' || c.relname || ' row security ' || c.relrowsecurity || ' forced ' || c.relforcerowsecurity
			from pg_class c
			where c.relnamespace = 'public'::regnamespace
				and c.relkind in ('r', 'p')
		) objects`).Scan(&objects)
	if err != nil {
		return nil, fmt.Errorf("read schema objects: %w", err)
	}
	return objects, nil
}

// leftoverFaults reports faults a test installed without removing them: schema objects that differ from the
// migration baseline runTests records, and an unavailable Flipt fixture.
func leftoverFaults(ctx context.Context) []error {
	var faults []error
	objects, err := schemaObjects(ctx)
	if err != nil {
		return []error{err}
	}
	var changes []string
	if added := without(objects, migrationSchema); len(added) != 0 {
		changes = append(changes, fmt.Sprintf("added %v", added))
	}
	if removed := without(migrationSchema, objects); len(removed) != 0 {
		changes = append(changes, fmt.Sprintf("removed %v", removed))
	}
	if len(changes) != 0 {
		faults = append(faults, fmt.Errorf(
			"schema objects differ from the migration baseline: %s", strings.Join(changes, "; "),
		))
	}
	if !flipt.Available() {
		faults = append(faults, errors.New("the Flipt fixture is unavailable"))
	}
	return faults
}

func without(objects, baseline []string) []string {
	var rest []string
	for _, object := range objects {
		if !slices.Contains(baseline, object) {
			rest = append(rest, object)
		}
	}
	return rest
}

// leftoverSharedState reports process-wide state a serial test changed without restoring it: shared reference
// tables differing from their migration baseline, a missing production relationship baseline, or a fault
// leftoverFaults reports.
func leftoverSharedState(ctx context.Context) error {
	var languages int
	var baseline bool
	err := pgx.BeginTxFunc(ctx, api.db.Pool, pgx.TxOptions{AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `select count(*)
			from (
				(
					select code, name
					from languages
					except
					select code, name
					from tadoku_test_language_baseline
				)
				union all
				(
					select code, name
					from tadoku_test_language_baseline
					except
					select code, name
					from languages
				)
			) changed`).Scan(&languages)
		if err != nil {
			return err
		}
		return tx.QueryRow(ctx, `select count(*) = 2
			from permission_relationships
			where tenant = 'tadoku/prod'
				and object_type = 'app'
				and object_id = 'root'
				and (relation, subject_type, subject_id) in (($1, 'user', $2), ($3, 'user', $4))`,
			productionAdmin.Relation, strings.TrimPrefix(productionAdmin.Subject, "user:"),
			productionBan.Relation, strings.TrimPrefix(productionBan.Subject, "user:"),
		).Scan(&baseline)
	})
	if err != nil {
		return fmt.Errorf("read the parallel-phase baseline: %w", err)
	}

	var leftovers []error
	if languages != 0 {
		leftovers = append(leftovers, fmt.Errorf("%d languages rows differ from the migration baseline", languages))
	}
	if !baseline {
		leftovers = append(
			leftovers,
			errors.New("the production relationship baseline is missing; call resetRelationships after a reset"),
		)
	}
	leftovers = append(leftovers, leftoverFaults(ctx)...)
	if len(leftovers) != 0 {
		return fmt.Errorf(
			"a serial test left process-wide state behind for the parallel tests; "+
				"restore it with resetAfter or cleanup: %w",
			errors.Join(leftovers...),
		)
	}
	return nil
}

func TestParallelPhaseRequiresTheSharedBaseline(t *testing.T) {
	serialtest.Require(t, "shared reference data and Flipt faults")
	api.reset(t, "")
	if err := leftoverSharedState(t.Context()); err != nil {
		t.Fatalf("baseline after a reset: %v", err)
	}
	for _, leftover := range []struct {
		name  string
		want  string
		leave func(t *testing.T)
	}{
		{
			name: "language",
			want: "1 languages rows differ from the migration baseline",
			leave: func(t *testing.T) {
				insert := "insert into languages (code, name) values ('zzz', 'Leftover')"
				if _, err := api.db.Pool.Exec(t.Context(), insert); err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "production relationships",
			want: "the production relationship baseline is missing",
			leave: func(t *testing.T) {
				remove := "delete from permission_relationships where tenant = 'tadoku/prod'"
				if _, err := api.db.Pool.Exec(t.Context(), remove); err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "schema fault",
			want: "schema objects differ from the migration baseline: added [function leftover_fault() ",
			leave: func(t *testing.T) {
				serialtest.Require(t, "a schema fault")
				t.Cleanup(func() {
					_, err := api.db.Pool.Exec(context.Background(), `drop trigger leftover_fault on languages;
						drop function leftover_fault()`)
					if err != nil {
						t.Error(err)
					}
				})
				_, err := api.db.Pool.Exec(t.Context(), `create function leftover_fault() returns trigger
						language plpgsql as $$ begin return new; end; $$;
					create trigger leftover_fault before insert on languages
						for each row execute function leftover_fault()`)
				if err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "disabled trigger",
			want: "added [trigger leaderboard_versions_logs on logs enabled D]; " +
				"removed [trigger leaderboard_versions_logs on logs enabled O]",
			leave: func(t *testing.T) {
				serialtest.Require(t, "a schema fault")
				t.Cleanup(func() {
					enable := `alter table logs enable trigger leaderboard_versions_logs`
					_, err := api.db.Pool.Exec(context.Background(), enable)
					if err != nil {
						t.Error(err)
					}
				})
				_, err := api.db.Pool.Exec(t.Context(), `alter table logs disable trigger leaderboard_versions_logs`)
				if err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "column default",
			want: "added [column languages.name character varying(100) not null " +
				"default 'leftover'::character varying]",
			leave: func(t *testing.T) {
				serialtest.Require(t, "a schema fault")
				t.Cleanup(func() {
					restore := `alter table languages alter column name drop default`
					if _, err := api.db.Pool.Exec(context.Background(), restore); err != nil {
						t.Error(err)
					}
				})
				fault := `alter table languages alter column name set default 'leftover'`
				if _, err := api.db.Pool.Exec(t.Context(), fault); err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "Flipt",
			want: "the Flipt fixture is unavailable",
			leave: func(t *testing.T) {
				serialtest.Require(t, "a Flipt fault")
				flipt.SetUnavailable(true)
			},
		},
	} {
		t.Run(leftover.name, func(t *testing.T) {
			defer api.reset(t, "")
			leftover.leave(t)
			err := leftoverSharedState(t.Context())
			if err == nil || !strings.Contains(err.Error(), leftover.want) {
				t.Errorf("leftover state error = %v, want %q", err, leftover.want)
			}
		})
	}
}

func TestSharedRouterRefusesParallelRequestsOutsideScenarios(t *testing.T) {
	serialtest.Require(t, "the parallel-phase flag")
	parallelScenarios.Add(1)
	t.Cleanup(func() { parallelScenarios.Add(-1) })

	outside := httptest.NewRecorder()
	api.handler.ServeHTTP(outside, httptest.NewRequest(http.MethodGet, "/livez", nil))
	if outside.Code != http.StatusInternalServerError ||
		!strings.Contains(outside.Body.String(), "outside its scenario") {
		t.Errorf("request outside a scenario: status=%d body=%q, want the guard's refusal", outside.Code, outside.Body)
	}

	inside := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/livez", nil)
	api.handler.ServeHTTP(inside, request.WithContext(context.WithValue(request.Context(), scenarioRequestKey{}, true)))
	if inside.Code != http.StatusOK {
		t.Errorf("scenario request: status=%d, want %d", inside.Code, http.StatusOK)
	}
}

// recordingT records failures instead of failing the test, so a test can observe theWorld refusing a scope.
type recordingT struct {
	testing.TB
	failures []string
}

type recordedFatal struct{}

func (r *recordingT) Errorf(format string, args ...any) {
	r.failures = append(r.failures, fmt.Sprintf(format, args...))
}

func (r *recordingT) Fatalf(format string, args ...any) {
	r.failures = append(r.failures, fmt.Sprintf(format, args...))
	panic(recordedFatal{})
}

// observeWorld runs theWorld with a recorder and returns the failures it reported.
func observeWorld(t *testing.T, fn func()) []string {
	return observe(t, func(recorder testing.TB) { theWorld(recorder, fixtureInstant, fn) })
}

// observe runs fn with a recorder in place of t and returns the failures fn reported.
func observe(t *testing.T, fn func(testing.TB)) []string {
	recorder := &recordingT{TB: t}
	func() {
		defer func() {
			if recovered := recover(); recovered != nil && recovered != (recordedFatal{}) {
				panic(recovered)
			}
		}()
		fn(recorder)
	}()
	return recorder.failures
}

func TestResetRefusesALiveScenario(t *testing.T) {
	serialtest.Require(t, "the shared database reset")
	liveScenarios.Add(1)
	failures := observe(t, func(t testing.TB) { api.resetDatabase(t, t.Context(), nil) })
	liveScenarios.Add(-1)
	if len(failures) != 1 || !strings.Contains(failures[0], "a scenario never resets") {
		t.Errorf("reset with a live scenario: failures %q, want the scenario refusal", failures)
	}
}

func TestWithJWTTimeRestoresTheFixtureInstant(t *testing.T) {
	serialtest.Require(t, "jwt.TimeFunc")
	t.Run("signed now", func(t *testing.T) {
		withJWTTime(t, time.Now)
		if jwt.TimeFunc().Before(fixtureInstant.Add(time.Hour)) {
			t.Errorf("jwt.TimeFunc() = %s, want the current time", jwt.TimeFunc())
		}
	})
	if got := jwt.TimeFunc(); !got.Equal(fixtureInstant) {
		t.Errorf("jwt.TimeFunc() after the test = %s, want the fixture instant %s", got, fixtureInstant)
	}
}

func TestTheWorldRefusesUnsettledScopes(t *testing.T) {
	if failures := observeWorld(t, func() {
		api.handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/livez", nil))
	}); len(failures) != 0 {
		t.Errorf("settled scope failed: %q", failures)
	}

	release := make(chan struct{})
	blocked := sharedRouter{next: http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-release })}
	var served sync.WaitGroup
	failures := observeWorld(t, func() {
		served.Go(func() { blocked.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil)) })
		for inFlight.Load() == 0 {
			time.Sleep(time.Millisecond)
		}
	})
	close(release)
	served.Wait()
	if len(failures) != 1 || !strings.Contains(failures[0], "1 requests are still in flight") {
		t.Errorf("scope with a request in flight: failures %q, want the in-flight refusal", failures)
	}

	release = make(chan struct{})
	failures = observeWorld(t, func() {
		served.Go(func() { blocked.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil)) })
		for inFlight.Load() == 0 {
			time.Sleep(time.Millisecond)
		}
		panic(recordedFatal{})
	})
	close(release)
	served.Wait()
	if len(failures) != 1 || !strings.Contains(failures[0], "1 requests are still in flight") {
		t.Errorf("failing scope with a request in flight: failures %q, want the in-flight refusal", failures)
	}

	t.Run("scenario", func(t *testing.T) {
		newScenario(t, "primary")
		failures := observeWorld(t, func() { t.Error("a scenario test ran a TheWorld scope") })
		if len(failures) != 1 || !strings.Contains(failures[0], "s.clock") {
			t.Errorf("scenario TheWorld: failures %q, want the s.clock refusal", failures)
		}
	})
}
