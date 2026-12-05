package e2e_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testvalkey"
	valkeygo "github.com/valkey-io/valkey-go"
)

// fixtureSQL runs fixture and verification SQL as the owner role. A type assertion can't recover its pool, and since
// every e2e file shares the package, gopolicy's e2e-owner-pool rule flags reading the pool outside these methods.
type fixtureSQL struct{ pool *pgxpool.Pool }

func (f fixtureSQL) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	return f.pool.Exec(ctx, sql, args...)
}

func (f fixtureSQL) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	return f.pool.Query(ctx, sql, args...)
}

func (f fixtureSQL) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	return f.pool.QueryRow(ctx, sql, args...)
}

// bubbleAppPool opens a pool for application code in the calling testing/synctest bubble, with the restricted
// application role's configuration and tracer when it is not nil, and closes it before the bubble ends: a pool shared
// with code outside the bubble can abort the process.
func bubbleAppPool(t testing.TB, tracer pgx.QueryTracer) *pgxpool.Pool {
	t.Helper()
	return openBubblePool(t, api.db.AppPool.Config(), tracer)
}

// bubbleOwnerPool opens the owner role's pool in the calling testing/synctest bubble, for fixture and verification
// SQL only, and closes it before the bubble ends.
func bubbleOwnerPool(t testing.TB) fixtureSQL {
	t.Helper()
	return fixtureSQL{pool: openBubblePool(t, api.db.Pool.Config(), nil)}
}

func openBubblePool(t testing.TB, config *pgxpool.Config, tracer pgx.QueryTracer) *pgxpool.Pool {
	t.Helper()
	if tracer != nil {
		config.ConnConfig.Tracer = tracer
	}
	pool, err := pgxpool.NewWithConfig(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}

// newBubbleRouter builds, in the calling testing/synctest bubble, the production router for a latency check: the
// restricted application role through bubbleAppPool with tracer, transactional writes, and the real admission store,
// leaderboard and avatar caches on one synchronous Valkey client (DisableAutoPipelining) opened in the bubble. Its
// local JWKS server serves jwks, pass publishedJWKS, closes every connection and is closed before it returns, so no
// JWKS traffic or keep-alive connection reaches the timers a check measures. Password hashing keeps identity's fixed
// cost.
func newBubbleRouter(t *testing.T, tracer pgx.QueryTracer, jwks []byte) http.Handler {
	t.Helper()
	pool := bubbleAppPool(t, tracer)
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)
	rawURL, err := testvalkey.URL()
	if err != nil {
		t.Fatal(err)
	}
	option, err := valkeygo.ParseURL(rawURL)
	if err != nil {
		t.Fatal(err)
	}
	// Test safety: use the suite's leased DB, but keep the client inside the synctest bubble.
	option.SelectDB = leaderboardValkeyDatabase()
	option.ForceSingleClient = true
	option.DisableRetry = true
	option.DisableAutoPipelining = true
	client, err := valkeygo.NewClient(option)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(client.Close)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Connection", "close")
		_, _ = w.Write(jwks)
	}))
	t.Cleanup(server.Close)

	handler, _, err := newTestRouterWithLeaderboard(
		ctx, pool, pool, slog.New(slog.NewTextHandler(io.Discard, nil)), false, client, time.Second,
		withCacheValkey(client), func(endpoints *routerEndpoints) { endpoints.jwks = server.URL },
	)
	if err != nil {
		t.Fatal(err)
	}
	server.Close()
	return handler
}
