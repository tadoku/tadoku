package leaderboard

import (
	"context"
	"encoding/json"
	"maps"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	facetsTTL      = time.Minute
	facetsCapacity = 4096
)

// facetsCache keeps the filter counts this process read, for facetsTTL, and runs one load for simultaneous misses of
// the same key. facetsTTL bounds how long counts lag a write that keeps the board's version, such as a tag-only edit;
// a write that changes the board's scores moves its version and so the key, and the next read counts it.
// facetsCapacity bounds the entries one process keeps, because filter values are free text and callers can name any
// number of keys.
type facetsCache struct {
	now func(context.Context) time.Time

	mu       sync.Mutex
	entries  map[string]facetsEntry
	inflight map[string]*facetsLoad
}

type facetsEntry struct {
	facets  *Facets
	expires time.Time
}

type facetsLoad struct {
	done    chan struct{}
	waiters int
	facets  *Facets
	err     error
}

func newFacetsCache(now func(context.Context) time.Time) *facetsCache {
	return &facetsCache{
		now:      now,
		entries:  make(map[string]facetsEntry),
		inflight: make(map[string]*facetsLoad),
	}
}

// get returns the counts kept under key, or loads them. The load runs without the caller's cancellation, so the
// callers that wait on it are served even if the first one leaves. A failed load is not kept. Callers must not modify
// the counts.
func (c *facetsCache) get(
	ctx context.Context,
	key string,
	load func(context.Context) (*Facets, error),
) (*Facets, error) {
	c.mu.Lock()
	if entry, ok := c.entries[key]; ok && c.now(ctx).Before(entry.expires) {
		c.mu.Unlock()
		return entry.facets, nil
	}
	if running, ok := c.inflight[key]; ok {
		running.waiters++
		c.mu.Unlock()
		select {
		case <-running.done:
			return running.facets, running.err
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	running := &facetsLoad{done: make(chan struct{})}
	c.inflight[key] = running
	c.mu.Unlock()

	running.facets, running.err = load(context.WithoutCancel(ctx))

	c.mu.Lock()
	delete(c.inflight, key)
	if running.err == nil {
		c.keep(c.now(ctx), key, running.facets)
	}
	c.mu.Unlock()
	close(running.done)
	return running.facets, running.err
}

// keep stores facets under key, first dropping expired entries when the cache is full; c.mu must be held.
// ponytail: when every entry is still fresh, all are forgotten; evict the least recently read instead if hit rates
// show it matters.
func (c *facetsCache) keep(now time.Time, key string, facets *Facets) {
	if len(c.entries) >= facetsCapacity {
		maps.DeleteFunc(c.entries, func(_ string, entry facetsEntry) bool { return !now.Before(entry.expires) })
	}
	if len(c.entries) >= facetsCapacity {
		clear(c.entries)
	}
	c.entries[key] = facetsEntry{facets: facets, expires: now.Add(facetsTTL)}
}

// forget drops every entry whose key starts with prefix.
func (c *facetsCache) forget(prefix string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	maps.DeleteFunc(c.entries, func(key string, _ facetsEntry) bool { return strings.HasPrefix(key, prefix) })
}

// facetsKey names the counts of board b at version under filter f in the context's tenant. Each list is sorted, so
// every spelling of one filter shares a key; parse has already deduplicated it and normalized its tags.
func (c *Cache) facetsKey(ctx context.Context, b board, version int64, f filter) (string, error) {
	values, err := json.Marshal([3]any{
		slices.Sorted(slices.Values(f.languageCodes)),
		slices.Sorted(slices.Values(f.activityIDs)),
		slices.Sorted(slices.Values(f.tags)),
	})
	if err != nil {
		return "", err
	}
	return c.cacheKey(ctx, "facets:"+string(b)+":"+strconv.FormatInt(version, 10)+":"+string(values))
}
