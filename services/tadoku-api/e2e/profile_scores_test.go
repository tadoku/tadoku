package e2e_test

import (
	"net/http"
	"testing"
)

func TestImmersionProfileYearlyScoresByUserID(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"guest", "populated"}, want: http.StatusOK},
		{description: []string{"user", "populated"}, want: http.StatusOK},
		{description: []string{"user2", "populated"}, want: http.StatusOK},
		{description: []string{"admin", "populated"}, want: http.StatusOK},
		{description: []string{"unknown", "user"}, want: http.StatusOK},
		{description: []string{"nil", "user"}, want: http.StatusOK},
		{description: []string{"invalid", "user"}, want: http.StatusBadRequest},
		{description: []string{"empty"}, want: http.StatusOK},
		{description: []string{"empty", "year"}, want: http.StatusOK},
		{description: []string{"previous", "year"}, want: http.StatusOK},
		{description: []string{"rounded", "totals"}, want: http.StatusOK},
		{description: []string{"halfway", "score"}, want: http.StatusOK},
		{description: []string{"next", "year"}, want: http.StatusOK},
		{description: []string{"zero", "year"}, want: http.StatusBadRequest},
		{description: []string{"negative", "year"}, want: http.StatusBadRequest},
		{description: []string{"wrapped", "year"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "year"}, want: http.StatusBadRequest},
		{description: []string{"overflow", "year"}, want: http.StatusBadRequest},
		{description: []string{"all", "deleted"}, want: http.StatusOK},
	}
	for _, test := range tests {
		name := APITestName("ImmersionProfileYearlyScoresByUserID", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want,
				implementation{name: "tadoku-api", handler: api.handler},
			)
		})
	}
}
