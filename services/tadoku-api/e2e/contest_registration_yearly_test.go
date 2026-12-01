package e2e_test

import (
	"net/http"
	"testing"
)

func TestListYearlyContestRegistrations(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"owner", "mixed", "history"}, want: http.StatusOK},
		{description: []string{"admin", "mixed", "history"}, want: http.StatusOK},
		{description: []string{"other", "user", "mixed", "history"}, want: http.StatusOK},
		{description: []string{"guest", "mixed", "history"}, want: http.StatusOK},
		{description: []string{"missing", "contest", "owner"}, want: http.StatusOK},
		{description: []string{"deleted", "user"}, want: http.StatusOK},
		{description: []string{"empty", "year"}, want: http.StatusOK},
		{description: []string{"unknown", "user"}, want: http.StatusOK},
		{description: []string{"nil", "user"}, want: http.StatusOK},
		{description: []string{"start", "year", "boundaries"}, want: http.StatusOK},
		{description: []string{"deleted", "contests", "and", "registrations"}, want: http.StatusOK},
		{description: []string{"stored", "ordering", "and", "hydration"}, want: http.StatusOK},
		{description: []string{"empty", "stored", "arrays"}, want: http.StatusOK},
		{description: []string{"invalid", "stored", "activity"}, want: http.StatusInternalServerError},
		{description: []string{"hidden", "invalid", "activity"}, want: http.StatusOK},
		{description: []string{"first", "page", "has", "next", "page", "token"}, want: http.StatusOK},
		{description: []string{"last", "page", "omits", "next", "page", "token"}, want: http.StatusOK},
		{description: []string{"page", "beyond", "registrations"}, want: http.StatusOK},
		{description: []string{"no", "parameters", "returns", "first", "page"}, want: http.StatusOK},
		{description: []string{"default", "page", "size", "caps", "at", "50"}, want: http.StatusOK},
		{description: []string{"page", "size", "above", "maximum", "capped"}, want: http.StatusOK},
		{description: []string{"negative", "page", "size"}, want: http.StatusBadRequest},
		{description: []string{"negative", "page"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "user", "id"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "year"}, want: http.StatusBadRequest},
		{description: []string{"overflowing", "year"}, want: http.StatusBadRequest},
		{description: []string{"negative", "year"}, want: http.StatusBadRequest},
		{description: []string{"zero", "year"}, want: http.StatusBadRequest},
		{description: []string{"int32", "wrapped", "year"}, want: http.StatusBadRequest},
	}

	for _, test := range tests {
		name := APITestName("ListYearlyContestRegistrations", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want,
				implementation{name: "tadoku-api", handler: api.handler},
			)
		})
	}
}
