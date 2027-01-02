package e2e_test

import (
	"context"
	"errors"
	"fmt"
	"os"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testvalkey"
	valkeygo "github.com/valkey-io/valkey-go"
)

const leaderboardValkeyLeaseKey = "tadoku-api:e2e:leaderboard:lease"

type leaderboardValkeyFixture struct {
	client   valkeygo.Client
	token    string
	database int
}

func newLeaderboardValkeyFixture(ctx context.Context) (_ *leaderboardValkeyFixture, err error) {
	database, err := shardValkeyDatabase(os.Getenv("TEST_TOTAL_SHARDS"), os.Getenv("TEST_SHARD_INDEX"))
	if err != nil {
		return nil, err
	}
	if os.Getenv(journeyProbeEnv) != "" {
		// Test safety: a journey probe process runs while its parent holds the shard's database; no suite uses 9.
		database = 9
	}
	rawURL, err := testvalkey.URL()
	if err != nil {
		return nil, err
	}
	option, err := valkeygo.ParseURL(rawURL)
	if err != nil {
		return nil, fmt.Errorf("parse test Valkey URL: %w", err)
	}
	// Test safety: each process leases its reserved logical database before any reset.
	option.SelectDB = database
	option.ForceSingleClient = true
	option.DisableRetry = true
	client, err := valkeygo.NewClient(option)
	if err != nil {
		return nil, fmt.Errorf("open test Valkey: %w", err)
	}
	complete := false
	defer func() {
		if !complete {
			client.Close()
		}
	}()

	token := uuid.NewString()
	result := client.Do(ctx, client.B().Set().Key(leaderboardValkeyLeaseKey).Value(token).Nx().Build())
	if result.Error() != nil {
		if errors.Is(result.Error(), valkeygo.Nil) {
			return nil, fmt.Errorf("test Valkey DB %d is already leased "+
				"(after an interrupted run, restart with: eval \"$(tools/test-services.sh up)\")", database)
		}
		return nil, fmt.Errorf("lease test Valkey DB %d: %w", database, result.Error())
	}

	fixture := &leaderboardValkeyFixture{client: client, token: token, database: database}
	defer func() {
		if !complete {
			cleanupCtx, cancel := context.WithTimeout(context.Background(), testValkeyTimeout)
			defer cancel()
			_ = fixture.release(cleanupCtx)
		}
	}()

	keys, err := fixture.cacheKeys(ctx)
	if err != nil {
		return nil, fmt.Errorf("inspect test leaderboard keys: %w", err)
	}
	if len(keys) != 0 {
		return nil, fmt.Errorf("test Valkey DB %d contains leaderboard keys; refusing to overwrite them "+
			"(after an interrupted run, restart with: eval \"$(tools/test-services.sh up)\")", database)
	}

	complete = true
	return fixture, nil
}

func newClosedLeaderboardValkeyClient() (valkeygo.Client, error) {
	rawURL, err := testvalkey.URL()
	if err != nil {
		return nil, err
	}
	option, err := valkeygo.ParseURL(rawURL)
	if err != nil {
		return nil, err
	}
	option.SelectDB = leaderboardValkeyDatabase()
	client, err := valkeygo.NewClient(option)
	if err != nil {
		return nil, err
	}
	client.Close()
	return client, nil
}

func leaderboardValkeyDatabase() int {
	return leaderboardValkey.database
}

func (f *leaderboardValkeyFixture) reset(ctx context.Context) error {
	if f == nil {
		return nil
	}
	if err := f.ownsLease(ctx); err != nil {
		return err
	}
	keys, err := f.cacheKeys(ctx)
	if err != nil || len(keys) == 0 {
		return err
	}
	return f.client.Do(ctx, f.client.B().Del().Key(keys...).Build()).Error()
}

func (f *leaderboardValkeyFixture) cacheKeys(ctx context.Context) ([]string, error) {
	var keys []string
	for _, pattern := range []string{
		"leaderboard:*",
		"tenant:*:leaderboard:*",
		"tenant:*:identity:*",
		"tenant:*:profile:*",
		"tenant:*:oauth:*",
	} {
		matched, err := f.keysMatching(ctx, pattern)
		if err != nil {
			return nil, err
		}
		keys = append(keys, matched...)
	}
	return keys, nil
}

// keysMatching scans the leased database for pattern; a key can appear more than once.
func (f *leaderboardValkeyFixture) keysMatching(ctx context.Context, pattern string) ([]string, error) {
	var keys []string
	var cursor uint64
	for {
		page, err := f.client.Do(
			ctx,
			f.client.B().Scan().Cursor(cursor).Match(pattern).Count(100).Build(),
		).AsScanEntry()
		if err != nil {
			return nil, err
		}
		keys = append(keys, page.Elements...)
		if page.Cursor == 0 {
			return keys, nil
		}
		cursor = page.Cursor
	}
}

func (f *leaderboardValkeyFixture) close() error {
	if f == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), testValkeyTimeout)
	defer cancel()

	err := f.reset(ctx)
	err = errors.Join(err, f.release(ctx))
	f.client.Close()
	return err
}

func (f *leaderboardValkeyFixture) release(ctx context.Context) error {
	if err := f.ownsLease(ctx); err != nil {
		return err
	}
	return f.client.Do(ctx, f.client.B().Del().Key(leaderboardValkeyLeaseKey).Build()).Error()
}

func (f *leaderboardValkeyFixture) ownsLease(ctx context.Context) error {
	token, err := f.client.Do(ctx, f.client.B().Get().Key(leaderboardValkeyLeaseKey).Build()).ToString()
	if err != nil {
		return fmt.Errorf("read test Valkey lease: %w", err)
	}
	if token != f.token {
		return fmt.Errorf("test Valkey DB %d lease ownership changed", f.database)
	}
	return nil
}
