package leaderboard

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

type fakeClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *fakeClock) Now(context.Context) time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func (c *facetsCache) size() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.entries)
}

// waiting reports how many callers wait on the load running for key.
func (c *facetsCache) waiting(key string) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	if running, ok := c.inflight[key]; ok {
		return running.waiters
	}
	return 0
}

func newFacetsFixture() (*facetsCache, *fakeClock) {
	clock := &fakeClock{now: time.Date(2026, 12, 17, 0, 0, 0, 0, time.UTC)}
	return newFacetsCache(clock.Now), clock
}

func countingLoad(loads *atomic.Int32, facets *Facets) func(context.Context) (*Facets, error) {
	return func(context.Context) (*Facets, error) {
		loads.Add(1)
		return facets, nil
	}
}

func TestFacetsCacheRunsOneLoadForSimultaneousMisses(t *testing.T) {
	cache, _ := newFacetsFixture()
	release := make(chan struct{})
	started := make(chan struct{})
	var loads atomic.Int32
	want := &Facets{Tags: []TagFacet{{Tag: "manga", Participants: 3}}}
	load := func(context.Context) (*Facets, error) {
		if loads.Add(1) == 1 {
			close(started)
		}
		<-release
		return want, nil
	}

	const callers = 20
	results := make(chan *Facets, callers)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		got, err := cache.get(t.Context(), "key", load)
		if err != nil {
			t.Error(err)
		}
		results <- got
	}()
	<-started
	for range callers - 1 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			got, err := cache.get(t.Context(), "key", load)
			if err != nil {
				t.Error(err)
			}
			results <- got
		}()
	}
	waitFor(t, func() bool { return cache.waiting("key") == callers-1 })
	close(release)
	wg.Wait()
	close(results)

	if got := loads.Load(); got != 1 {
		t.Errorf("loads = %d; want 1 for %d simultaneous misses", got, callers)
	}
	for got := range results {
		if got != want {
			t.Errorf("a caller got %+v; want the single load's result", got)
		}
	}
}

func TestFacetsCacheServesAnEntryUntilItsTTL(t *testing.T) {
	cache, clock := newFacetsFixture()
	var loads atomic.Int32
	load := countingLoad(&loads, &Facets{})

	for _, step := range []struct {
		advance time.Duration
		loads   int32
	}{
		{0, 1},
		{facetsTTL - time.Second, 1},
		{time.Second, 2},
		{time.Second, 2},
	} {
		clock.Advance(step.advance)
		if _, err := cache.get(t.Context(), "key", load); err != nil {
			t.Fatal(err)
		}
		if got := loads.Load(); got != step.loads {
			t.Fatalf("after %v more: loads = %d; want %d", step.advance, got, step.loads)
		}
	}
}

func TestFacetsCacheKeepsNoFailure(t *testing.T) {
	cache, _ := newFacetsFixture()
	failure := errors.New("postgres unavailable")
	var loads atomic.Int32
	load := func(context.Context) (*Facets, error) {
		if loads.Add(1) == 1 {
			return nil, failure
		}
		return &Facets{}, nil
	}

	if _, err := cache.get(t.Context(), "key", load); !errors.Is(err, failure) {
		t.Fatalf("first get: error = %v; want %v", err, failure)
	}
	if _, err := cache.get(t.Context(), "key", load); err != nil {
		t.Fatalf("second get: %v; want the failure not to be kept", err)
	}
	if got := loads.Load(); got != 2 {
		t.Errorf("loads = %d; want 2", got)
	}
}

func TestFacetsCacheHoldsAtMostItsCapacity(t *testing.T) {
	cache, _ := newFacetsFixture()
	var loads atomic.Int32
	load := countingLoad(&loads, &Facets{})

	for i := range facetsCapacity * 3 {
		if _, err := cache.get(t.Context(), fmt.Sprintf("key-%d", i), load); err != nil {
			t.Fatal(err)
		}
		if got := cache.size(); got > facetsCapacity {
			t.Fatalf("after %d keys the cache holds %d entries; want at most %d", i+1, got, facetsCapacity)
		}
	}
}

func TestFacetsCacheServesWaitersWhenTheFirstCallerLeaves(t *testing.T) {
	cache, _ := newFacetsFixture()
	leaderCtx, leave := context.WithCancel(t.Context())
	started, release := make(chan struct{}), make(chan struct{})
	want := &Facets{}
	var loads atomic.Int32
	load := func(ctx context.Context) (*Facets, error) {
		loads.Add(1)
		close(started)
		<-release
		return want, ctx.Err()
	}

	leader := make(chan error, 1)
	go func() {
		_, err := cache.get(leaderCtx, "key", load)
		leader <- err
	}()
	<-started
	waiter := make(chan error, 1)
	go func() {
		got, err := cache.get(t.Context(), "key", load)
		if err == nil && got != want {
			err = fmt.Errorf("got %+v; want the shared result", got)
		}
		waiter <- err
	}()
	waitFor(t, func() bool { return cache.waiting("key") == 1 })
	leave()
	close(release)

	if err := <-waiter; err != nil {
		t.Errorf("waiter after the first caller left: %v; want the shared result", err)
	}
	if err := <-leader; err != nil {
		t.Errorf("first caller: %v; want the load to finish despite its cancellation", err)
	}
	if _, err := cache.get(t.Context(), "key", load); err != nil || loads.Load() != 1 {
		t.Errorf("next caller: error %v after %d loads; want the kept result from one load", err, loads.Load())
	}
}

func TestFacetsCacheReleasesACanceledWaiter(t *testing.T) {
	cache, _ := newFacetsFixture()
	started, release := make(chan struct{}), make(chan struct{})
	defer close(release)
	go func() {
		_, _ = cache.get(t.Context(), "key", func(context.Context) (*Facets, error) {
			close(started)
			<-release
			return &Facets{}, nil
		})
	}()
	<-started

	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := cache.get(ctx, "key", nil); !errors.Is(err, context.Canceled) {
		t.Errorf("canceled waiter: error = %v; want %v without waiting for the load", err, context.Canceled)
	}
}

func TestFacetsCacheLoadKeepsTheCallerDeadline(t *testing.T) {
	cache, _ := newFacetsFixture()
	want := time.Now().Add(time.Hour)
	ctx, cancel := context.WithDeadline(t.Context(), want)
	defer cancel()

	_, err := cache.get(ctx, "key", func(ctx context.Context) (*Facets, error) {
		if got, ok := ctx.Deadline(); !ok || !got.Equal(want) {
			return nil, fmt.Errorf("load deadline = %v, %t; want %v", got, ok, want)
		}
		return &Facets{}, nil
	})
	if err != nil {
		t.Error(err)
	}
}

func TestFacetsCachePanickingLoadReleasesItsKey(t *testing.T) {
	cache, _ := newFacetsFixture()
	started, release := make(chan struct{}), make(chan struct{})
	panicked := make(chan any, 1)
	go func() {
		defer func() { panicked <- recover() }()
		_, _ = cache.get(t.Context(), "key", func(context.Context) (*Facets, error) {
			close(started)
			<-release
			panic("query failed")
		})
	}()
	<-started
	waiter := make(chan error, 1)
	go func() {
		_, err := cache.get(t.Context(), "key", nil)
		waiter <- err
	}()
	waitFor(t, func() bool { return cache.waiting("key") == 1 })
	close(release)

	if got := <-panicked; got == nil {
		t.Error("the panic did not reach the first caller")
	}
	if err := <-waiter; !errors.Is(err, errFacetsLoadPanicked) {
		t.Errorf("waiter: error = %v; want %v", err, errFacetsLoadPanicked)
	}
	var loads atomic.Int32
	if _, err := cache.get(t.Context(), "key", countingLoad(&loads, &Facets{})); err != nil || loads.Load() != 1 {
		t.Errorf("next caller: error %v after %d loads; want a fresh load", err, loads.Load())
	}
}

func TestFacetsCacheWhenFullKeepsFreshEntries(t *testing.T) {
	cache, clock := newFacetsFixture()
	var loads atomic.Int32
	load := countingLoad(&loads, &Facets{})
	get := func(key string) {
		t.Helper()
		if _, err := cache.get(t.Context(), key, load); err != nil {
			t.Fatal(err)
		}
	}

	for i := range facetsCapacity / 2 {
		get(fmt.Sprintf("old-%d", i))
	}
	clock.Advance(facetsTTL / 2)
	for i := range facetsCapacity / 2 {
		get(fmt.Sprintf("hot-%d", i))
	}
	get("spray")
	if got := cache.size(); got != facetsCapacity {
		t.Fatalf("a new key in a full, fresh cache: size %d; want it uncached at %d", got, facetsCapacity)
	}

	clock.Advance(facetsTTL/2 + time.Second)
	before := loads.Load()
	get("new")
	get("hot-0")
	if got := cache.size(); got != facetsCapacity/2+1 {
		t.Errorf("after the old half expired: size %d; want the hot half plus the new key, %d", got, facetsCapacity/2+1)
	}
	if got := loads.Load() - before; got != 1 {
		t.Errorf("loads for a new key and a hot one = %d; want 1, the hot one kept", got)
	}
}

func TestFacetsKeySharesEverySpellingOfAFilter(t *testing.T) {
	cache := NewCache(nil, time.Second)
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	key := func(f Filters) string {
		t.Helper()
		parsed, err := f.parse()
		if err != nil {
			t.Fatal(err)
		}
		k, err := cache.facetsKey(ctx, globalBoard, 7, parsed)
		if err != nil {
			t.Fatal(err)
		}
		return k
	}

	same := []Filters{
		{LanguageCodes: []string{"jpn", "deu"}, ActivityIDs: []int{2, 1}, Tags: []string{"manga", "book"}},
		{
			LanguageCodes: []string{"deu", "jpn", "deu"},
			ActivityIDs:   []int{1, 2, 2},
			Tags:          []string{" Book ", "MANGA", "manga"},
		},
	}
	if a, b := key(same[0]), key(same[1]); a != b {
		t.Errorf("two spellings of one filter got different keys:\n%s\n%s", a, b)
	}
}

func TestFacetsKeySeparatesTenantsBoardsVersionsAndFilters(t *testing.T) {
	cache := NewCache(nil, time.Second)
	production := tenant.WithKey(t.Context(), tenant.Production())
	other := tenant.WithKey(t.Context(), newFacetsTestTenant(t).Key())
	contest := contestBoard(uuid.MustParse("f0000000-0000-4000-8000-0000000000d1"))

	cases := []struct {
		name    string
		ctx     context.Context
		board   board
		version int64
		filter  filter
	}{
		{"base", production, globalBoard, 1, filter{tags: []string{"a", "b"}}},
		{"other tenant", other, globalBoard, 1, filter{tags: []string{"a", "b"}}},
		{"yearly board", production, yearlyBoard(2026), 1, filter{tags: []string{"a", "b"}}},
		{"contest board", production, contest, 1, filter{tags: []string{"a", "b"}}},
		{"next version", production, globalBoard, 2, filter{tags: []string{"a", "b"}}},
		{"one tag holding a comma", production, globalBoard, 1, filter{tags: []string{"a,b"}}},
		{"language instead of tag", production, globalBoard, 1, filter{languageCodes: []string{"a", "b"}}},
		{"no filter", production, globalBoard, 1, filter{}},
	}
	seen := map[string]string{}
	for _, c := range cases {
		k, err := cache.facetsKey(c.ctx, c.board, c.version, c.filter)
		if err != nil {
			t.Fatal(err)
		}
		if previous, ok := seen[k]; ok {
			t.Errorf("%q and %q share the key %s", previous, c.name, k)
		}
		seen[k] = c.name
	}

	if _, err := cache.facetsKey(t.Context(), globalBoard, 1, filter{}); err == nil {
		t.Error("a key without a tenant: want an error")
	}
}

func newFacetsTestTenant(t *testing.T) tenant.TestKey {
	t.Helper()
	key, err := tenant.ParseTestTenant("tadoku/facets-" + uuid.NewString()[:8])
	if err != nil {
		t.Fatal(err)
	}
	return key
}

func waitFor(t *testing.T, done func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !done() {
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting")
		}
		time.Sleep(time.Millisecond)
	}
}
