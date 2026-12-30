package e2e_test

import (
	"io"
	"log/slog"
	"maps"
	"net/http"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

func TestImmersionLogCreate(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"amount", "unit", "tags"}, want: http.StatusOK},
		{description: []string{"language", "specific", "unit"}, want: http.StatusOK},
		{description: []string{"generic", "unit", "for", "other", "language"}, want: http.StatusOK},
		{description: []string{"both", "priority", "modifiers"}, want: http.StatusOK},
		{description: []string{"contest", "modes"}, want: http.StatusOK},
		{description: []string{"pinned", "fallback"}, want: http.StatusOK},
		{description: []string{"unmatched"}, want: http.StatusOK},
		{description: []string{"reading", "pages", "key"}, want: http.StatusOK},
		{description: []string{"writing", "pages", "key"}, want: http.StatusOK},
		{
			description: []string{"characters", "key", "language", "rate"},
			want:        http.StatusOK,
		},
		{description: []string{"dense", "listening"}, want: http.StatusOK},
		{description: []string{"dense", "speaking"}, want: http.StatusOK},
		{
			description: []string{"two", "column", "pages"},
			want:        http.StatusOK,
		},
		{
			description: []string{"manga", "over", "two", "column"},
			want:        http.StatusOK,
		},
		{description: []string{"registration", "within", "grace"}, want: http.StatusOK},
		{description: []string{"missing", "platform"}, want: http.StatusNotFound},
		{description: []string{"invalid", "tags", "before", "registration"}, want: http.StatusBadRequest},
		{description: []string{"registration", "not", "owned"}, want: http.StatusBadRequest},
		{description: []string{"registration", "language"}, want: http.StatusBadRequest},
		{description: []string{"registration", "activity"}, want: http.StatusBadRequest},
		{description: []string{"registration", "outside", "grace"}, want: http.StatusBadRequest},
		{description: []string{"duplicate", "registration", "ids"}, want: http.StatusBadRequest},
		{description: []string{"description", "too", "long"}, want: http.StatusBadRequest},
		{description: []string{"idempotency", "key", "not", "a", "uuid"}, want: http.StatusBadRequest},
		{description: []string{"nul", "description"}, want: http.StatusBadRequest},
		{description: []string{"nul", "language", "code"}, want: http.StatusBadRequest},
		{description: []string{"nul", "tag"}, want: http.StatusBadRequest},
		{description: []string{"language", "code", "too", "long"}, want: http.StatusBadRequest},
		{description: []string{"old", "unit", "key"}, want: http.StatusBadRequest},
		{description: []string{"retired", "unit", "key"}, want: http.StatusBadRequest},
		{description: []string{"minute", "amount", "on", "timed", "activity"}, want: http.StatusBadRequest},
		{description: []string{"pages", "on", "listening"}, want: http.StatusBadRequest},
		{description: []string{"duration", "unknown", "language"}, want: http.StatusBadRequest},
		{description: []string{"account", "deletion", "locked"}, want: http.StatusConflict},
		{description: []string{"guest", "empty", "body"}, want: http.StatusUnauthorized},
		{description: []string{"empty", "body"}, want: http.StatusBadRequest},
	}
	for _, test := range tests {
		name := APITestName("ImmersionLogCreate", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}

func TestImmersionLogUpdate(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
		at          time.Time
	}{
		{description: []string{"owner", "duration"}, want: http.StatusOK},
		{description: []string{"admin", "amount"}, want: http.StatusOK},
		{description: []string{"owner", "language", "detached"}, want: http.StatusOK},
		{description: []string{"attached", "same", "language"}, want: http.StatusOK},
		{description: []string{"ongoing", "and", "ended"}, want: http.StatusOK},
		{
			description: []string{"exact", "contest", "end"},
			want:        http.StatusOK,
			at:          time.Date(2026, 9, 12, 0, 0, 0, 0, time.UTC),
		},
		{description: []string{"ended", "today", "only"}, want: http.StatusOK},
		{description: []string{"contest", "end", "day"}, want: http.StatusOK},
		{description: []string{"missing", "platform"}, want: http.StatusNotFound},
		{description: []string{"nonowner", "before", "invalid", "tags"}, want: http.StatusForbidden},
		{description: []string{"frozen", "after", "invalid", "tags"}, want: http.StatusBadRequest},
		{description: []string{"description", "too", "long"}, want: http.StatusBadRequest},
		{description: []string{"retired", "unit", "key"}, want: http.StatusBadRequest},
		{description: []string{"language", "attached"}, want: http.StatusBadRequest},
		{description: []string{"unknown", "language", "detached"}, want: http.StatusBadRequest},
		{description: []string{"nul", "language", "code"}, want: http.StatusBadRequest},
		{description: []string{"frozen"}, want: http.StatusConflict},
		{description: []string{"account", "deletion", "locked"}, want: http.StatusConflict},
		{description: []string{"missing"}, want: http.StatusNotFound},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"empty", "body"}, want: http.StatusBadRequest},
	}
	for _, test := range tests {
		name := APITestName("ImmersionLogUpdate", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			at := test.at
			if at.IsZero() {
				at = fixtureInstant
			}
			runScenarioCaseAt(t, name, test.want, at,
				implementation{name: "tadoku-api", handler: api.handler},
			)
		})
	}
}

func scoringTestRouter(t *testing.T) (http.Handler, *prometheus.Registry) {
	t.Helper()
	registry := prometheus.NewRegistry()
	handler, _, err := newTestRouterWithLogger(
		t.Context(),
		api.db.AppPool,
		api.db.AppPool,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		func(endpoints *routerEndpoints) { endpoints.registry = registry },
	)
	if err != nil {
		t.Fatal(err)
	}
	return handler, registry
}

func TestLogScoringOutcomes(t *testing.T) {
	t.Parallel()

	for _, test := range []struct {
		fixture string
		status  int
		outcome string
	}{
		{"ImmersionLogCreate/200_unmatched", http.StatusOK, "unmatched"},
		{"ImmersionLogCreate/200_language_specific_unit", http.StatusOK, "matched"},
		{"ImmersionLogCreate/200_contest_modes", http.StatusOK, "matched"},
		{"ImmersionLogUpdate/200_owner_duration", http.StatusOK, "unmatched"},
		{"ImmersionScorePreview/200_uncovered_input", http.StatusOK, ""},
		{"ImmersionLogCreate/404_missing_platform", http.StatusNotFound, ""},
	} {
		t.Run(test.fixture, func(t *testing.T) {
			handler, registry := scoringTestRouter(t)
			runScenarioCase(t, test.fixture, test.status, implementation{name: "tadoku-api", handler: handler})

			checkScoringOutcomes(t, registry, test.outcome)
		})
	}
}

func checkScoringOutcomes(t *testing.T, registry *prometheus.Registry, outcome string) {
	t.Helper()
	want := map[string]float64{"matched/production": 0, "unmatched/production": 0}
	if outcome != "" {
		want[outcome+"/test"] = 1
	}
	got := outcomeCounts(t, registry, "tadoku_api_scoring_log_inputs_total")
	if !maps.Equal(got, want) {
		t.Errorf("scored log inputs = %v, want %v", got, want)
	}
}
