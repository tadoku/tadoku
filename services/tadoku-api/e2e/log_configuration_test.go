package e2e_test

import (
	"net/http"
	"testing"
)

func TestImmersionLogGetConfigurations(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"empty_history"}, want: http.StatusOK},
		{description: []string{"populated"}, want: http.StatusOK},
		{description: []string{"other_user_history"}, want: http.StatusOK},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
	}
	for _, test := range tests {
		name := APITestName("ImmersionLogGetConfigurations", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want,
				implementation{name: "tadoku-api", handler: api.handler},
			)
		})
	}
}
