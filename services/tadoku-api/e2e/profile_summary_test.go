package e2e_test

import (
	"net/http"
	"testing"
)

func TestImmersionProfileFetchSummary(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"all", "time"}, want: http.StatusOK},
		{description: []string{"tied", "days"}, want: http.StatusOK},
		{description: []string{"tied", "days", "before", "rounding"}, want: http.StatusOK},
		{description: []string{"sum", "before", "rounding"}, want: http.StatusOK},
		{description: []string{"year"}, want: http.StatusOK},
		{description: []string{"combined", "filters"}, want: http.StatusOK},
		{description: []string{"year", "with", "filters"}, want: http.StatusOK},
		{description: []string{"empty", "year"}, want: http.StatusOK},
		{description: []string{"invalid", "year"}, want: http.StatusBadRequest},
		{description: []string{"long", "tag"}, want: http.StatusBadRequest},
	}
	for _, test := range tests {
		name := APITestName("ImmersionProfileFetchSummary", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want,
				implementation{name: "tadoku-api", handler: api.handler},
			)
		})
	}
}
