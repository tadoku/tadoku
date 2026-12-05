package e2e_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testvalkey"
	valkeygo "github.com/valkey-io/valkey-go"
)

// bubblePool opens a pool in the calling testing/synctest bubble with fixture's configuration, its role included,
// and tracer when it is not nil, and closes it before the bubble ends: a pool shared with code outside the bubble can
// abort the process.
func bubblePool(t testing.TB, fixture *pgxpool.Pool, tracer pgx.QueryTracer) *pgxpool.Pool {
	t.Helper()
	config := fixture.Config()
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
// restricted application role through bubblePool with tracer, the real admission store on a synchronous Valkey client
// (DisableAutoPipelining) and transactional writes. Its local JWKS server serves jwks, pass publishedJWKS, closes
// every connection and is closed before it returns, so no JWKS traffic or keep-alive connection reaches the timers a
// check measures. Password hashing keeps identity's fixed cost.
func newBubbleRouter(t *testing.T, tracer pgx.QueryTracer, jwks []byte) http.Handler {
	t.Helper()
	pool := bubblePool(t, api.db.AppPool, tracer)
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

	handler, _, err := newTestRouterWithLogger(
		ctx, pool, pool, slog.New(slog.NewTextHandler(io.Discard, nil)), withIdentityValkey(client),
		func(endpoints *routerEndpoints) { endpoints.jwks = server.URL },
	)
	if err != nil {
		t.Fatal(err)
	}
	server.Close()
	return handler
}
