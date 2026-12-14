package e2e_test

import (
	"context"
	"crypto/rand"
	"io"
	"log/slog"
	"maps"
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/features/leaderboard"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testvalkey"
	valkeygo "github.com/valkey-io/valkey-go"
)

func TestLeaderboardReadsCountEachOutcomeOnce(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name        string
		operation   string
		description []string
		want        int
		seed        bool
		valkey      func(*testing.T) valkeygo.Client
		counted     string
	}{
		{
			name:        "hit",
			operation:   "ImmersionFetchLeaderboardGlobal",
			description: []string{"cache", "hit"},
			want:        http.StatusOK,
			seed:        true,
			counted:     "hit",
		},
		{
			name:        "rebuild",
			operation:   "ImmersionFetchLeaderboardGlobal",
			description: []string{"cache", "miss"},
			want:        http.StatusOK,
			counted:     "rebuild",
		},
		{
			name:        "filtered",
			operation:   "ImmersionFetchLeaderboardGlobal",
			description: []string{"language", "filtered"},
			want:        http.StatusOK,
			counted:     "filtered",
		},
		{
			name:        "fallback when Valkey is down",
			operation:   "ImmersionFetchLeaderboardGlobal",
			description: []string{"cache", "unavailable"},
			want:        http.StatusOK,
			valkey:      closedValkey,
			counted:     "fallback",
		},
		{
			name:        "fallback when the rebuild fails",
			operation:   "ImmersionFetchLeaderboardGlobal",
			description: []string{"cache", "miss"},
			want:        http.StatusOK,
			valkey:      rebuildDeniedValkey,
			counted:     "fallback",
		},
		{
			name:        "failed read",
			operation:   "ImmersionContestFetchLeaderboard",
			description: []string{"missing", "contest", "cache", "miss"},
			want:        http.StatusNotFound,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			client := leaderboardValkey.client
			if test.valkey != nil {
				client = test.valkey(t)
			}
			registry := prometheus.NewRegistry()
			service := leaderboard.NewService(
				leaderboard.NewRepository(api.db.AppPool),
				leaderboard.NewCache(client, time.Second),
				contests.NewService(contests.NewContestsRepository(api.db.AppPool)).ContestEnd,
				registry,
			)
			handler, _, err := newTestRouterWithLeaderboardService(
				t.Context(),
				api.db.AppPool,
				api.db.AppPool,
				slog.New(slog.NewTextHandler(io.Discard, nil)),
				false,
				service,
				tenant.Deployment{},
			)
			if err != nil {
				t.Fatal(err)
			}
			s := newFixtureScenario(t)
			if test.seed {
				seedLeaderboardCache(t, s.tenant(t, primaryRole).String(), "leaderboard:global", "hit")
			}

			directory := filepath.Join("testdata", APITestName(test.operation, test.want, test.description...))
			s.runCase(t, directory, test.want, fixtureInstant, implementation{name: "tadoku-api", handler: handler})

			want := map[string]float64{
				"hit/production":      0,
				"rebuild/production":  0,
				"filtered/production": 0,
				"fallback/production": 0,
			}
			if test.counted != "" {
				want[test.counted+"/test"] = 1
			}
			if got := leaderboardReads(t, registry); !maps.Equal(got, want) {
				t.Errorf("leaderboard reads = %v, want %v", got, want)
			}
		})
	}
}

func closedValkey(t *testing.T) valkeygo.Client {
	t.Helper()
	client, err := newClosedLeaderboardValkeyClient()
	if err != nil {
		t.Fatal(err)
	}
	return client
}

func rebuildDeniedValkey(t *testing.T) valkeygo.Client {
	t.Helper()
	admin := leaderboardValkey.client
	username := "tadoku_api_e2e_" + rand.Text()
	rule := admin.B().AclSetuser().Username(username).Rule("reset", "on", ">synthetic", "~*", "+@all", "-del").Build()
	if err := admin.Do(t.Context(), rule).Error(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		if err := admin.Do(ctx, admin.B().AclDeluser().Username(username).Build()).Error(); err != nil {
			t.Errorf("delete test Valkey user: %v", err)
		}
	})

	rawURL, err := testvalkey.URL()
	if err != nil {
		t.Fatal(err)
	}
	option, err := valkeygo.ParseURL(rawURL)
	if err != nil {
		t.Fatal(err)
	}
	option.Username = username
	option.Password = "synthetic"
	option.SelectDB = leaderboardValkeyDatabase()
	option.ForceSingleClient = true
	option.DisableRetry = true
	client, err := valkeygo.NewClient(option)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(client.Close)
	return client
}

func leaderboardReads(t *testing.T, registry *prometheus.Registry) map[string]float64 {
	t.Helper()
	families, err := registry.Gather()
	if err != nil {
		t.Fatal(err)
	}

	reads := map[string]float64{}
	for _, family := range families {
		if family.GetName() != "tadoku_api_leaderboard_reads_total" {
			continue
		}
		for _, metric := range family.GetMetric() {
			labels := map[string]string{}
			for _, pair := range metric.GetLabel() {
				labels[pair.GetName()] = pair.GetValue()
			}
			reads[labels["outcome"]+"/"+labels["tenant_kind"]] = metric.GetCounter().GetValue()
		}
	}
	return reads
}
