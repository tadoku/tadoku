package e2e_test

import (
	"net/http"
	"testing"
	"time"
)

func TestImmersionLogCreate(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description          []string
		want                 int
		scoringEngineEnabled bool
	}{
		{description: []string{"amount", "unit", "tags", "disabled"}, want: http.StatusOK},
		{description: []string{"language", "specific", "unit", "disabled"}, want: http.StatusOK},
		{description: []string{"generic", "unit", "for", "other", "language"}, want: http.StatusOK},
		{description: []string{"duration", "disabled", "without", "platform"}, want: http.StatusOK},
		{description: []string{"both", "authoritative", "priority", "modifiers"}, want: http.StatusOK, scoringEngineEnabled: true},
		{description: []string{"authoritative", "contest", "modes"}, want: http.StatusOK, scoringEngineEnabled: true},
		{description: []string{"authoritative", "pinned", "fallback"}, want: http.StatusOK, scoringEngineEnabled: true},
		{description: []string{"authoritative", "unmatched"}, want: http.StatusOK, scoringEngineEnabled: true},
		{description: []string{"authoritative", "reading", "pages", "key"}, want: http.StatusOK, scoringEngineEnabled: true},
		{description: []string{"authoritative", "writing", "pages", "key"}, want: http.StatusOK, scoringEngineEnabled: true},
		{
			description:          []string{"authoritative", "characters", "key", "language", "rate"},
			want:                 http.StatusOK,
			scoringEngineEnabled: true,
		},
		{description: []string{"authoritative", "dense", "listening"}, want: http.StatusOK, scoringEngineEnabled: true},
		{description: []string{"authoritative", "dense", "speaking"}, want: http.StatusOK, scoringEngineEnabled: true},
		{
			description:          []string{"authoritative", "two", "column", "pages"},
			want:                 http.StatusOK,
			scoringEngineEnabled: true,
		},
		{
			description:          []string{"authoritative", "manga", "over", "two", "column"},
			want:                 http.StatusOK,
			scoringEngineEnabled: true,
		},
		{description: []string{"registration", "within", "grace"}, want: http.StatusOK},
		{description: []string{"authoritative", "missing", "platform"}, want: http.StatusNotFound, scoringEngineEnabled: true},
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
			handler := http.Handler(api.handler)
			if test.scoringEngineEnabled {
				handler = scoringEnabledHandler
			}
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: handler})
		})
	}
}

func TestImmersionLogUpdate(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description          []string
		want                 int
		scoringEngineEnabled bool
		at                   time.Time
	}{
		{description: []string{"owner", "duration", "disabled"}, want: http.StatusOK},
		{description: []string{"admin", "amount", "disabled"}, want: http.StatusOK},
		{description: []string{"owner", "language", "detached"}, want: http.StatusOK},
		{description: []string{"attached", "same", "language"}, want: http.StatusOK},
		{description: []string{"authoritative", "ongoing", "and", "ended"}, want: http.StatusOK, scoringEngineEnabled: true},
		{description: []string{"authoritative", "exact", "contest", "end"}, want: http.StatusOK, scoringEngineEnabled: true, at: time.Date(2026, 9, 12, 0, 0, 0, 0, time.UTC)},
		{description: []string{"authoritative", "ended", "today", "only"}, want: http.StatusOK, scoringEngineEnabled: true},
		{description: []string{"disabled", "without", "platform"}, want: http.StatusOK},
		{description: []string{"disabled", "contest", "end", "day"}, want: http.StatusOK},
		{description: []string{"authoritative", "missing", "platform"}, want: http.StatusNotFound, scoringEngineEnabled: true},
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
			handler := http.Handler(api.handler)
			if test.scoringEngineEnabled {
				handler = scoringEnabledHandler
			}
			at := test.at
			if at.IsZero() {
				at = fixtureInstant
			}
			runScenarioCaseAt(t, name, test.want, at,
				implementation{name: "tadoku-api", handler: handler},
			)
		})
	}
}
