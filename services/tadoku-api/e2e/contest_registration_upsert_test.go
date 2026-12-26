package e2e_test

import (
	"net/http"
	"testing"
)

func TestUpsertContestRegistration(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"creates", "before", "contest", "start"}, want: http.StatusOK},
		{description: []string{"creates", "on", "registration", "end", "date"}, want: http.StatusOK},
		{description: []string{"creates", "after", "registration", "end"}, want: http.StatusForbidden},
		{description: []string{"updates", "after", "registration", "end"}, want: http.StatusOK},
		{description: []string{"refuses", "new", "registration", "for", "ended", "contest"}, want: http.StatusForbidden},
		{description: []string{"updates", "existing", "registration"}, want: http.StatusOK},
		{description: []string{"malformed", "json"}, want: http.StatusBadRequest},
		{
			description: []string{"missing", "body"},
			want:        http.StatusBadRequest,
		},
		{
			description: []string{"missing", "contest", "with", "missing", "body"},
			want:        http.StatusBadRequest,
		},
		{description: []string{"no", "languages"}, want: http.StatusBadRequest},
		{description: []string{"too", "many", "languages"}, want: http.StatusBadRequest},
		{description: []string{"duplicate", "languages"}, want: http.StatusBadRequest},
		{description: []string{"unknown", "language"}, want: http.StatusBadRequest},
		{description: []string{"language", "not", "allowed"}, want: http.StatusBadRequest},
		{description: []string{"missing", "contest", "wins", "over", "invalid", "languages"}, want: http.StatusNotFound},
		{description: []string{"deleted", "contest"}, want: http.StatusNotFound},
		{description: []string{"soft", "deleted", "registration", "is", "not", "resurrected"}, want: http.StatusInternalServerError},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"account", "deletion", "in", "progress"}, want: http.StatusConflict},
	}

	for _, test := range tests {
		name := APITestName("UpsertContestRegistration", test.want, test.description...)

		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want,
				implementation{name: "tadoku-api", handler: api.handler},
			)
		})
	}
}
