package e2e_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

var (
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

// leftoverSharedState reports process-wide state a serial test changed without restoring it: shared reference
// tables differing from their migration baseline, a missing production relationship baseline or an unavailable Flipt
// fixture.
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
	if !flipt.Available() {
		leftovers = append(leftovers, errors.New("the Flipt fixture is unavailable"))
	}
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
	recorder := &recordingT{TB: t}
	func() {
		defer func() {
			if recovered := recover(); recovered != nil && recovered != (recordedFatal{}) {
				panic(recovered)
			}
		}()
		theWorld(recorder, fixtureInstant, fn)
	}()
	return recorder.failures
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
