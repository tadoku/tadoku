package e2e_test

import (
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/features/leaderboard"
	valkeygo "github.com/valkey-io/valkey-go"
)

// newLeaderboardService wires the leaderboard service as cmd/tadoku-api does, with the contests feature answering
// contest ends.
func newLeaderboardService(
	pool *pgxpool.Pool,
	client valkeygo.Client,
	timeout time.Duration,
	registerer prometheus.Registerer,
) *leaderboard.Service {
	return leaderboard.NewService(
		leaderboard.NewRepository(pool),
		leaderboard.NewCache(client, timeout),
		contests.NewService(contests.NewContestsRepository(pool)).ContestEnd,
		registerer,
	)
}
