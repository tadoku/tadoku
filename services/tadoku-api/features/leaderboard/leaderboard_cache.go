package leaderboard

import (
	"context"
	"fmt"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
	valkeygo "github.com/valkey-io/valkey-go"
)

var rebuildScript = valkeygo.NewLuaScript(`
local current = redis.call('GET', KEYS[2])
local built = current and string.match(current, '^version:(%d+):')
if built and (#built > #ARGV[1] or (#built == #ARGV[1] and built > ARGV[1])) then
  return 0
end
redis.call('DEL', KEYS[2], KEYS[1])
for i = 2, #ARGV, 2000 do
  redis.call('ZADD', KEYS[1], unpack(ARGV, i, math.min(i + 1999, #ARGV)))
end
redis.call('SET', KEYS[2], 'version:' .. ARGV[1] .. ':' .. redis.call('ZCARD', KEYS[1]) .. ':4dp-even')
return 1
`)

var boardScript = valkeygo.NewLuaScript(`
local size = redis.call('ZCARD', KEYS[1])
if redis.call('GET', KEYS[2]) ~= 'version:' .. ARGV[1] .. ':' .. size .. ':4dp-even' then
  return false
end
return redis.call('ZRANGE', KEYS[1], 0, -1, 'REV', 'WITHSCORES')
`)

const rememberedScores = 200_000

type Cache struct {
	client           valkeygo.Client
	operationTimeout time.Duration

	mu sync.Mutex
	// remembered holds the production boards this process read or rebuilt, by key. A version names one board, so pages
	// are cut from it until the board's version moves on, with no Valkey command: Upstash bills each command a script
	// runs.
	// ponytail: once they hold more than rememberedScores scores, every board is forgotten; evict the least recently
	// read board instead if boards outgrow the bound.
	remembered map[string]rememberedBoard
	// rememberedCount is the number of scores remembered holds, counting an empty board as one.
	rememberedCount int

	facets *facetsCache
}

type rememberedBoard struct {
	version int64
	scores  []score
}

func NewCache(client valkeygo.Client, operationTimeout time.Duration) *Cache {
	return &Cache{
		client:           client,
		operationTimeout: operationTimeout,
		remembered:       make(map[string]rememberedBoard),
		facets:           newFacetsCache(timex.Now),
	}
}

func (c *Cache) cacheKey(ctx context.Context, key string) (string, error) {
	tenantKey, ok := tenant.FromContext(ctx)
	if !ok {
		return "", errx.NewUnavailableError("leaderboard cache requires a tenant", nil)
	}

	return "tenant:" + tenantKey.String() + ":" + key, nil
}

func (c *Cache) boardKey(ctx context.Context, b board) (string, error) {
	return c.cacheKey(ctx, "leaderboard:"+string(b))
}

func (c *Cache) DeleteTestTenant(ctx context.Context, key tenant.TestKey) error {
	if key.String() == "" {
		return fmt.Errorf("leaderboard deletion requires a test tenant")
	}
	prefix, err := c.cacheKey(tenant.WithKey(ctx, key.Key()), "")
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(ctx, c.operationTimeout)
	defer cancel()
	var cursor uint64
	for {
		page, err := c.client.Do(ctx, c.client.B().Scan().Cursor(cursor).Match(prefix+"*").Count(500).Build()).AsScanEntry()
		if err != nil {
			return fmt.Errorf("scan tenant leaderboard keys: %w", err)
		}

		for start := 0; start < len(page.Elements); start += 500 {
			end := min(start+500, len(page.Elements))
			err := c.client.Do(ctx, c.client.B().Unlink().Key(page.Elements[start:end]...).Build()).Error()
			if err != nil {
				return fmt.Errorf("unlink tenant leaderboard keys: %w", err)
			}
		}
		if page.Cursor == 0 {
			return nil
		}
		cursor = page.Cursor
	}
}

// fetchPage reports a miss exactly as fetchBoard does.
func (c *Cache) fetchPage(ctx context.Context, key string, version, start int64, pageSize int) (*page, bool, error) {
	scores, exists, err := c.fetchBoard(ctx, key, version)
	if err != nil || !exists {
		return nil, exists, err
	}
	return cutPage(scores, int(start), pageSize), true, nil
}

// fetchMember reports a miss exactly as fetchBoard does; the page it returns holds only userID, or nothing when userID
// is not on the board.
func (c *Cache) fetchMember(ctx context.Context, key string, version int64, userID uuid.UUID) (*page, bool, error) {
	scores, exists, err := c.fetchBoard(ctx, key, version)
	if err != nil || !exists {
		return nil, exists, err
	}
	return memberAt(scores, userID), true, nil
}

// fetchBoard returns the scores of the board built from version in the cache's order, or reports a miss unless the
// ":last_updated" marker matches the version, set size and score format. Boards built under an earlier score
// format miss even for ended contests. Callers must not modify the scores. Production boards are remembered.
// Test tenants always read Valkey because recreating a tenant restarts its versions.
func (c *Cache) fetchBoard(ctx context.Context, key string, version int64) ([]score, bool, error) {
	tenantKey, _ := tenant.FromContext(ctx)
	production := tenantKey == tenant.Production()
	if production {
		c.mu.Lock()
		board, ok := c.remembered[key]
		c.mu.Unlock()
		if ok && board.version == version {
			return board.scores, true, nil
		}
	}

	scores, exists, err := c.readScores(ctx, key, version)
	if err != nil || !exists || !production {
		return scores, exists, err
	}
	c.remember(key, version, scores)
	return scores, true, nil
}

// remember keeps scores, in the cache's order, as the board built from version, unless a later one is remembered.
func (c *Cache) remember(key string, version int64, scores []score) {
	c.mu.Lock()
	defer c.mu.Unlock()
	previous, ok := c.remembered[key]
	if ok && previous.version > version || len(scores) > rememberedScores {
		return
	}
	c.rememberedCount += max(1, len(scores))
	if ok {
		c.rememberedCount -= max(1, len(previous.scores))
	}
	if c.rememberedCount > rememberedScores {
		clear(c.remembered)
		c.rememberedCount = max(1, len(scores))
	}
	c.remembered[key] = rememberedBoard{version: version, scores: scores}
}

func (c *Cache) readScores(ctx context.Context, key string, version int64) ([]score, bool, error) {
	ctx, cancel := context.WithTimeout(ctx, c.operationTimeout)
	defer cancel()

	keys := []string{key, key + ":last_updated"}
	reply, err := boardScript.Exec(ctx, c.client, keys, []string{strconv.FormatInt(version, 10)}).ToArray()
	if valkeygo.IsValkeyNil(err) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("fetch leaderboard %s: %w", key, err)
	}

	scores := make([]score, len(reply)/2)
	for i := range scores {
		member, err := reply[2*i].ToString()
		if err != nil {
			return nil, false, fmt.Errorf("parse leaderboard %s: %w", key, err)
		}
		id, err := uuid.Parse(member)
		if err != nil {
			return nil, false, fmt.Errorf("parse leaderboard %s member %q: %w", key, member, err)
		}
		value, err := reply[2*i+1].AsFloat64()
		if err != nil {
			return nil, false, fmt.Errorf("parse leaderboard %s: %w", key, err)
		}
		scores[i] = score{userID: id, value: value}
	}
	return scores, true, nil
}

// rebuild publishes scores, with no expiry, as the board built from version, unless the cache holds a board built
// from a later one. The script compares versions as decimal strings, so it stays exact beyond float precision.
// A production board it publishes is remembered.
func (c *Cache) rebuild(ctx context.Context, key string, scores []score, version int64) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, c.operationTimeout)
	defer cancel()

	args := make([]string, 0, 1+len(scores)*2)
	args = append(args, strconv.FormatInt(version, 10))
	for _, item := range scores {
		args = append(args, strconv.FormatFloat(item.value, 'f', -1, 64), item.userID.String())
	}
	published, err := rebuildScript.Exec(ctx, c.client, []string{key, key + ":last_updated"}, args).ToInt64()
	if err != nil {
		return false, fmt.Errorf("rebuild leaderboard %s: %w", key, err)
	}
	if tenantKey, _ := tenant.FromContext(ctx); published == 1 && tenantKey == tenant.Production() {
		board := slices.Clone(scores)
		sortBoard(board)
		c.remember(key, version, board)
	}
	return published == 1, nil
}
