package e2e_test

import (
	"net/http"
	"testing"
)

func TestIdentityGuestRefusals(t *testing.T) {
	t.Parallel()
	for _, test := range []struct {
		description []string
		want        int
	}{
		{description: []string{"registration", "malformed"}, want: http.StatusBadRequest},
		{description: []string{"recovery", "malformed"}, want: http.StatusBadRequest},
		{description: []string{"profile", "without", "session"}, want: http.StatusUnauthorized},
		{description: []string{"password", "without", "session"}, want: http.StatusUnauthorized},
		{description: []string{"logout", "without", "session"}, want: http.StatusNoContent},
	} {
		name := APITestName("IdentityGuestRefusals", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
