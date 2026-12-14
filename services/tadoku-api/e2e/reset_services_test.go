package e2e_test

import (
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/leaderboard"
	featureprofile "github.com/tadoku/tadoku/services/tadoku-api/features/profile"
)

// resetServices replaces the shared profile and leaderboard services after a reset. The leaderboard service remembers
// production boards by version, and a reset restarts the production tenant's versions.
func (s *suite) resetServices() {
	if s.profile != nil {
		*s.profile = *featureprofile.NewService(
			featureprofile.NewRepository(s.db.AppPool),
			identity.NewReader(s.db.AppPool),
		)
	}
	if s.leaderboard != nil {
		*s.leaderboard = *leaderboard.NewService(
			leaderboard.NewRepository(s.db.AppPool),
			leaderboard.NewCache(leaderboardValkey.client, time.Second),
			prometheus.NewRegistry(),
		)
	}
}
