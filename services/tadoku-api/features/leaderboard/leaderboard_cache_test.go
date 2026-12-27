package leaderboard

import (
	"context"
	"errors"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testvalkey"
	valkeygo "github.com/valkey-io/valkey-go"
)

func TestFetchPageServesOnlyTheVersionTheBoardWasBuiltFrom(t *testing.T) {
	client := newLeaderboardTestClient(t)
	cache, tenantCtx, key := newCacheFixture(t, client)

	board := []score{{userID: uuid.New(), value: 10}}
	published, err := cache.rebuild(tenantCtx, key, board, 3)
	if err != nil || !published {
		t.Fatalf("publish board at version 3: published=%t error=%v", published, err)
	}

	for _, version := range []int64{2, 3, 4} {
		page, exists, err := cache.fetchPage(tenantCtx, key, version, 0, 25)
		if err != nil {
			t.Fatal(err)
		}
		if exists != (version == 3) {
			t.Errorf("fetch at version %d: page=%+v exists=%t; want a hit only at version 3", version, page, exists)
		}
	}
}

func TestRebuildKeepsABoardBuiltFromANewerVersion(t *testing.T) {
	tests := []struct {
		name         string
		newer, older int64
	}{
		{name: "small", newer: 5, older: 4},
		{name: "beyond float precision", newer: 1<<53 + 1, older: 1 << 53},
		{name: "more digits", newer: 10, older: 9},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			client := newLeaderboardTestClient(t)
			cache, tenantCtx, key := newCacheFixture(t, client)
			user := uuid.New()

			published, err := cache.rebuild(tenantCtx, key, []score{{userID: user, value: 20}}, test.newer)
			if err != nil || !published {
				t.Fatalf("publish board at version %d: published=%t error=%v", test.newer, published, err)
			}
			published, err = cache.rebuild(tenantCtx, key, []score{{userID: user, value: 10}}, test.older)
			if err != nil || published {
				t.Errorf("rebuild at version %d over %d: published=%t error=%v; want refused",
					test.older,
					test.newer,
					published,
					err,
				)
			}

			page, exists, err := cache.fetchPage(tenantCtx, key, test.newer, 0, 25)
			if err != nil || !exists {
				t.Fatalf("fetch at version %d: exists=%t error=%v", test.newer, exists, err)
			}
			if len(page.scores) != 1 || page.scores[0].value != 20 {
				t.Errorf("scores at version %d = %+v; want the newer board", test.newer, page.scores)
			}
		})
	}
}

func TestFetchPageServesTheBoardASameVersionRebuildRepublished(t *testing.T) {
	client := newLeaderboardTestClient(t)
	cache, tenantCtx, key := newCacheFixture(t, client)

	first, second, third, fourth := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	before := []score{{userID: first, value: 30}, {userID: second, value: 20}, {userID: fourth, value: 10}}
	after := []score{
		{userID: first, value: 30},
		{userID: second, value: 20},
		{userID: third, value: 15},
		{userID: fourth, value: 10},
	}
	published, err := cache.rebuild(tenantCtx, key, before, 1)
	if err != nil || !published {
		t.Fatalf("publish first board: published=%t error=%v", published, err)
	}
	published, err = cache.rebuild(tenantCtx, key, after, 1)
	if err != nil || !published {
		t.Fatalf("republish board: published=%t error=%v", published, err)
	}

	page, exists, err := cache.fetchPage(tenantCtx, key, 1, 2, 1)
	if err != nil || !exists {
		t.Fatalf("fetch page: exists=%t error=%v", exists, err)
	}

	entries := buildEntries(page)
	if len(entries) != 1 || entries[0].Rank != 3 || entries[0].IsTie || entries[0].UserID != third {
		t.Errorf("entries = %+v; want one untied entry at rank 3 from the republished board", entries)
	}
}

func TestRebuildPublishesBoardOf5001Scores(t *testing.T) {
	client := newLeaderboardTestClient(t)
	cache, tenantCtx, key := newCacheFixture(t, client)
	cache.operationTimeout = 5 * time.Second

	small := []score{{userID: uuid.New(), value: 1}}
	published, err := cache.rebuild(tenantCtx, key, small, 1)
	if err != nil || !published {
		t.Fatalf("publish small board: published=%t error=%v", published, err)
	}

	large := make([]score, 5001)
	for i := range large {
		large[i] = score{userID: uuid.New(), value: float64(i + 1)}
	}
	published, err = cache.rebuild(tenantCtx, key, large, 1)
	if err != nil || !published {
		t.Errorf("rebuild 5001 scores at the published version: published=%t error=%v", published, err)
	}

	page, exists, err := cache.fetchPage(tenantCtx, key, 1, 5000, 1)
	if err != nil || !exists {
		t.Fatalf("fetch last page: exists=%t error=%v", exists, err)
	}
	if page.totalCount != 5001 || len(page.scores) != 1 || page.scores[0] != large[0] {
		t.Errorf("last page = %+v; want the lowest of 5001 scores", page)
	}
}

func TestRebuildSetsNoExpiry(t *testing.T) {
	client := newLeaderboardTestClient(t)
	cache, tenantCtx, key := newCacheFixture(t, client)

	board := []score{{userID: uuid.New(), value: 10}}
	published, err := cache.rebuild(tenantCtx, key, board, 1)
	if err != nil || !published {
		t.Fatalf("publish board: published=%t error=%v", published, err)
	}

	for _, item := range []string{key, key + ":last_updated"} {
		if ttl := pttl(t, client, item); ttl != -1 {
			t.Errorf("%s PTTL = %d; want -1, no expiry", item, ttl)
		}
	}
}

func pttl(t *testing.T, client valkeygo.Client, key string) int64 {
	t.Helper()
	ttl, err := client.Do(t.Context(), client.B().Pttl().Key(key).Build()).AsInt64()
	if err != nil {
		t.Fatal(err)
	}
	return ttl
}

func TestFetchPageMissesWhenValkeyLosesAKeyUntilARebuild(t *testing.T) {
	for _, suffix := range []string{"", ":last_updated"} {
		t.Run("lost"+suffix, func(t *testing.T) {
			client := newLeaderboardTestClient(t)
			cache, tenantCtx, key := newCacheFixture(t, client)
			board := []score{{userID: uuid.New(), value: 10}}
			published, err := cache.rebuild(tenantCtx, key, board, 1)
			if err != nil || !published {
				t.Fatalf("publish board: published=%t error=%v", published, err)
			}

			loseKey(t, client, key+suffix)
			page, exists, err := cache.fetchPage(tenantCtx, key, 1, 0, 25)
			if err != nil || exists {
				t.Errorf("fetch after the loss: page=%+v exists=%t error=%v; want a miss", page, exists, err)
			}
			published, err = cache.rebuild(tenantCtx, key, board, 1)
			if err != nil || !published {
				t.Fatalf("rebuild after the loss: published=%t error=%v", published, err)
			}
			if _, exists, err := cache.fetchPage(tenantCtx, key, 1, 0, 25); err != nil || !exists {
				t.Errorf("fetch after the rebuild: exists=%t error=%v; want a hit", exists, err)
			}
		})
	}
}

func TestFetchPageMissesABoardThePreviousReleasePublished(t *testing.T) {
	client := newLeaderboardTestClient(t)
	cache, tenantCtx, key := newCacheFixture(t, client)
	user := uuid.New().String()
	previousRelease := []valkeygo.Completed{
		client.B().Zadd().Key(key).ScoreMember().ScoreMember(10, user).Build(),
		client.B().Set().Key(key + ":last_updated").Value("native:7:1").Build(),
	}
	for _, command := range previousRelease {
		if err := client.Do(t.Context(), command).Error(); err != nil {
			t.Fatal(err)
		}
	}

	for _, version := range []int64{0, 1, 7} {
		if page, exists, err := cache.fetchPage(tenantCtx, key, version, 0, 25); err != nil || exists {
			t.Errorf("fetch at version %d: page=%+v exists=%t error=%v; want a miss", version, page, exists, err)
		}
	}
	published, err := cache.rebuild(tenantCtx, key, []score{{userID: uuid.New(), value: 20}}, 1)
	if err != nil || !published {
		t.Errorf("rebuild over the previous release's board: published=%t error=%v", published, err)
	}
}

func newCacheFixture(t *testing.T, client valkeygo.Client) (*Cache, context.Context, string) {
	t.Helper()
	tenantKey, err := tenant.Parse("e2e/cache-" + uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	tenantCtx := tenant.WithKey(t.Context(), tenantKey)
	cache := NewCache(client, time.Second)
	key, err := cache.boardKey(tenantCtx, globalBoard)
	if err != nil {
		t.Fatal(err)
	}
	cleanupLeaderboardKeys(t, client, key)
	return cache, tenantCtx, key
}

func loseKey(t *testing.T, client valkeygo.Client, key string) {
	t.Helper()
	if err := client.Do(t.Context(), client.B().Del().Key(key).Build()).Error(); err != nil {
		t.Fatal(err)
	}
}

func TestFetchPageRespectsOperationTimeout(t *testing.T) {
	timeout := 20 * time.Millisecond
	cache := NewCache(&hangingValkey{Client: newLeaderboardTestClient(t)}, timeout)
	started := time.Now()
	_, _, err := cache.fetchPage(context.Background(), "leaderboard:global", 1, 0, 25)
	elapsed := time.Since(started)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("fetchPage error = %v, want context.DeadlineExceeded", err)
	}
	if elapsed < timeout {
		t.Errorf("fetchPage returned after %v; want at least %v", elapsed, timeout)
	}
	if elapsed > time.Second {
		t.Errorf("fetchPage hung for %v; want operationTimeout to bound it", elapsed)
	}
}

type hangingValkey struct {
	valkeygo.Client
}

func (hangingValkey) Do(ctx context.Context, _ valkeygo.Completed) valkeygo.ValkeyResult {
	<-ctx.Done()
	return valkeygo.NewErrorResult(ctx.Err())
}

func TestLeaderboardWithoutTenantDoesNotWriteCache(t *testing.T) {
	client := newLeaderboardTestClient(t)
	service := NewService(nil, NewCache(client, time.Second), nil, prometheus.NewRegistry())
	contestID := uuid.New()
	key := "leaderboard:contest:" + contestID.String()
	cleanupLeaderboardKeys(t, client, key)

	_, err := service.FetchContest(t.Context(), ContestRequest{ContestID: contestID})
	if errx.KindOf(err) != errx.Unavailable {
		t.Errorf("FetchContest without tenant = %v, want unavailable", err)
	}

	count, err := client.Do(t.Context(), client.B().Exists().Key(key, key+":last_updated").Build()).AsInt64()
	if err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Errorf("missing tenant wrote %d cache keys", count)
	}
}

func newLeaderboardTestClient(t *testing.T) valkeygo.Client {
	t.Helper()
	rawURL, err := testvalkey.URL()
	if err != nil {
		t.Fatal(err)
	}
	option, err := valkeygo.ParseURL(rawURL)
	if err != nil {
		t.Fatal(err)
	}
	option.SelectDB = 13
	option.ForceSingleClient = true
	option.DisableRetry = true

	client, err := valkeygo.NewClient(option)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(client.Close)
	return client
}

func cleanupLeaderboardKeys(t *testing.T, client valkeygo.Client, keys ...string) {
	t.Helper()
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()

		for _, key := range keys {
			err := client.Do(ctx, client.B().Del().Key(key, key+":last_updated").Build()).Error()
			if err != nil {
				t.Error(err)
			}
		}
	})
}

// countingValkey counts the commands sent through Do, except the EVAL a script falls back to on NOSCRIPT, and fails
// them while failing is set.
type countingValkey struct {
	valkeygo.Client
	sent    atomic.Int64
	failing atomic.Bool
}

func (c *countingValkey) Do(ctx context.Context, cmd valkeygo.Completed) valkeygo.ValkeyResult {
	if cmd.Commands()[0] != "EVAL" {
		c.sent.Add(1)
	}
	if c.failing.Load() {
		return valkeygo.NewErrorResult(errors.New("valkey down"))
	}
	return c.Client.Do(ctx, cmd)
}

func newProductionCacheFixture(t *testing.T) (*Cache, *countingValkey, context.Context, string) {
	t.Helper()
	client := newLeaderboardTestClient(t)
	counting := &countingValkey{Client: client}
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	cache := NewCache(counting, time.Second)
	key, err := cache.boardKey(ctx, contestBoard(uuid.New()))
	if err != nil {
		t.Fatal(err)
	}
	cleanupLeaderboardKeys(t, client, key)
	return cache, counting, ctx, key
}

func TestProductionReadsOfOneBoardVersionReachValkeyOnce(t *testing.T) {
	cache, valkey, ctx, key := newProductionCacheFixture(t)
	first, second, third := uuid.New(), uuid.New(), uuid.New()
	board := []score{{userID: first, value: 20}, {userID: second, value: 10}, {userID: third, value: 10}}
	if published, err := NewCache(valkey.Client, time.Second).rebuild(ctx, key, board, 4); err != nil || !published {
		t.Fatalf("publish board: published=%t error=%v", published, err)
	}
	sortBoard(board)

	var sent int64
	for i := range 3 {
		if i == 1 {
			sent = valkey.sent.Load()
		}
		top, exists, err := cache.fetchPage(ctx, key, 4, 0, 2)
		if err != nil || !exists {
			t.Fatalf("fetch first page: exists=%t error=%v", exists, err)
		}
		if entries := buildEntries(top); len(entries) != 2 || entries[0].UserID != first || entries[0].Rank != 1 ||
			entries[1].UserID != board[1].userID || entries[1].Rank != 2 || !entries[1].IsTie {
			t.Errorf("first page entries = %+v; want first at rank 1, then a tie at rank 2", entries)
		}
		next, exists, err := cache.fetchPage(ctx, key, 4, 2, 2)
		if err != nil || !exists {
			t.Fatalf("fetch second page: exists=%t error=%v", exists, err)
		}
		if entries := buildEntries(next); len(entries) != 1 || entries[0].UserID != board[2].userID ||
			entries[0].Rank != 2 || !entries[0].IsTie || next.totalCount != 3 {
			t.Errorf("second page = %+v entries %+v; want the other tie at rank 2 of 3", next, entries)
		}
		member, exists, err := cache.fetchMember(ctx, key, 4, third)
		if err != nil || !exists {
			t.Fatalf("fetch member: exists=%t error=%v", exists, err)
		}
		if entries := buildEntries(member); len(entries) != 1 || entries[0].UserID != third || entries[0].Rank != 2 {
			t.Errorf("member entries = %+v; want the member at rank 2", entries)
		}
		absent, exists, err := cache.fetchMember(ctx, key, 4, uuid.New())
		if err != nil || !exists || len(absent.scores) != 0 || absent.totalCount != 3 {
			t.Errorf("fetch absent member: board=%+v exists=%t error=%v; want an empty hit", absent, exists, err)
		}
	}
	if got := valkey.sent.Load() - sent; got != 0 {
		t.Errorf("repeating reads of one board version sent %d more commands; want 0", got)
	}
}

func TestProductionReadsOfABoardThisProcessRebuiltSkipValkey(t *testing.T) {
	cache, valkey, ctx, key := newProductionCacheFixture(t)
	first, second := uuid.New(), uuid.New()
	board := []score{{userID: second, value: 10}, {userID: first, value: 20}}
	if published, err := cache.rebuild(ctx, key, board, 4); err != nil || !published {
		t.Fatalf("rebuild board: published=%t error=%v", published, err)
	}
	board[0].value = 30

	sent := valkey.sent.Load()
	top, exists, err := cache.fetchPage(ctx, key, 4, 0, 25)
	if err != nil || !exists {
		t.Fatalf("fetch the rebuilt board: exists=%t error=%v", exists, err)
	}
	want := []score{{userID: first, value: 20}, {userID: second, value: 10}}
	if !slices.Equal(top.scores, want) {
		t.Errorf("rebuilt board = %+v; want the published scores in the cache's order %+v", top.scores, want)
	}
	if got := valkey.sent.Load() - sent; got != 0 {
		t.Errorf("reading a board this process rebuilt sent %d commands; want 0", got)
	}

	fromValkey, exists, err := NewCache(valkey.Client, time.Second).fetchPage(ctx, key, 4, 0, 25)
	if err != nil || !exists || !slices.Equal(fromValkey.scores, top.scores) {
		t.Errorf("Valkey holds %+v exists=%t error=%v; want the board %+v", fromValkey, exists, err, top.scores)
	}
}

func TestProductionRebuildsThatPublishNothingAreNotRemembered(t *testing.T) {
	cache, valkey, ctx, key := newProductionCacheFixture(t)
	user := uuid.New()
	published, err := NewCache(valkey.Client, time.Second).rebuild(ctx, key, []score{{userID: user, value: 30}}, 5)
	if err != nil || !published {
		t.Fatalf("publish version 5: published=%t error=%v", published, err)
	}

	published, err = cache.rebuild(ctx, key, []score{{userID: user, value: 10}}, 4)
	if err != nil || published {
		t.Fatalf("rebuild at version 4 over 5: published=%t error=%v; want refused", published, err)
	}
	valkey.failing.Store(true)
	if _, err := cache.rebuild(ctx, key, []score{{userID: user, value: 20}}, 6); err == nil {
		t.Fatal("rebuild at version 6 while Valkey fails: want an error")
	}
	valkey.failing.Store(false)

	for _, version := range []int64{4, 6} {
		if board, exists, err := cache.fetchPage(ctx, key, version, 0, 25); err != nil || exists {
			t.Errorf("fetch at version %d: board=%+v exists=%t error=%v; want a miss", version, board, exists, err)
		}
	}
	board, exists, err := cache.fetchPage(ctx, key, 5, 0, 25)
	if err != nil || !exists || len(board.scores) != 1 || board.scores[0].value != 30 {
		t.Errorf("fetch at version 5: board=%+v exists=%t error=%v; want the version 5 score", board, exists, err)
	}
}

func TestProductionReadsOfANewVersionMissUntilItIsPublished(t *testing.T) {
	cache, valkey, ctx, key := newProductionCacheFixture(t)
	user := uuid.New()
	published, err := cache.rebuild(ctx, key, []score{{userID: user, value: 10}}, 1)
	if err != nil || !published {
		t.Fatalf("publish version 1: published=%t error=%v", published, err)
	}
	if _, exists, err := cache.fetchPage(ctx, key, 1, 0, 25); err != nil || !exists {
		t.Fatalf("fetch version 1: exists=%t error=%v", exists, err)
	}

	sent := valkey.sent.Load()
	for range 2 {
		if board, exists, err := cache.fetchPage(ctx, key, 2, 0, 25); err != nil || exists {
			t.Fatalf("fetch version 2 early: board=%+v exists=%t error=%v; want a miss", board, exists, err)
		}
	}
	if got := valkey.sent.Load() - sent; got != 2 {
		t.Errorf("two misses sent %d commands; want 2, a miss is never remembered", got)
	}

	published, err = cache.rebuild(ctx, key, []score{{userID: user, value: 30}}, 2)
	if err != nil || !published {
		t.Fatalf("publish version 2: published=%t error=%v", published, err)
	}
	board, exists, err := cache.fetchPage(ctx, key, 2, 0, 25)
	if err != nil || !exists || len(board.scores) != 1 || board.scores[0].value != 30 {
		t.Errorf("fetch version 2: board=%+v exists=%t error=%v; want the version 2 score", board, exists, err)
	}
}

func TestProductionReadsAreNotRememberedAfterAValkeyError(t *testing.T) {
	cache, valkey, ctx, key := newProductionCacheFixture(t)
	board := []score{{userID: uuid.New(), value: 10}}
	published, err := NewCache(valkey.Client, time.Second).rebuild(ctx, key, board, 1)
	if err != nil || !published {
		t.Fatalf("publish board: published=%t error=%v", published, err)
	}

	valkey.failing.Store(true)
	if _, _, err := cache.fetchPage(ctx, key, 1, 0, 25); err == nil {
		t.Fatal("fetch while Valkey fails: want an error")
	}
	valkey.failing.Store(false)

	sent := valkey.sent.Load()
	if _, exists, err := cache.fetchPage(ctx, key, 1, 0, 25); err != nil || !exists {
		t.Fatalf("fetch after recovery: exists=%t error=%v", exists, err)
	}
	if got := valkey.sent.Load() - sent; got != 1 {
		t.Errorf("fetch after recovery sent %d commands; want 1", got)
	}
}

// A test tenant can be deleted and created again under the same key, which restarts its board versions, so its reads
// always go to Valkey, whose keys the deletion removes.
func TestTestTenantReadsAlwaysReachValkey(t *testing.T) {
	client := newLeaderboardTestClient(t)
	valkey := &countingValkey{Client: client}
	tenantKey, err := tenant.Parse("e2e/cache-" + uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	ctx := tenant.WithKey(t.Context(), tenantKey)
	cache := NewCache(valkey, time.Second)
	key, err := cache.boardKey(ctx, globalBoard)
	if err != nil {
		t.Fatal(err)
	}
	cleanupLeaderboardKeys(t, client, key)
	published, err := cache.rebuild(ctx, key, []score{{userID: uuid.New(), value: 10}}, 1)
	if err != nil || !published {
		t.Fatalf("publish board: published=%t error=%v", published, err)
	}

	sent := valkey.sent.Load()
	for range 2 {
		if _, exists, err := cache.fetchPage(ctx, key, 1, 0, 25); err != nil || !exists {
			t.Fatalf("fetch: exists=%t error=%v", exists, err)
		}
	}
	if got := valkey.sent.Load() - sent; got != 2 {
		t.Errorf("two test tenant reads sent %d commands; want 2", got)
	}
}
