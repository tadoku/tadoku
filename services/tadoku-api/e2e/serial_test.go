package e2e_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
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
			errors.New("the production relationship baseline is missing; reset PostgreSQL with resetDatabase"),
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

// recordingT records failures instead of failing the test, so a test can observe a helper refusing its input.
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
