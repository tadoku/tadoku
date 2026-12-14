package e2e_test

import (
	"net/http"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
)

func TestImmersionFeatureFlagDecisions(t *testing.T) {
	tests := []struct {
		description []string
		unavailable bool
	}{
		{description: []string{"user", "safe", "default"}},
		{description: []string{"provider", "unavailable", "safe", "default"}, unavailable: true},
	}
	for _, test := range tests {
		name := APITestName("ImmersionFeatureFlagDecisions", http.StatusOK, test.description...)
		t.Run(name, func(t *testing.T) {
			handler := http.Handler(api.handler)
			if test.unavailable {
				handler = withFliptUnavailable(t, handler)
			}
			runCase(t, api, name, http.StatusOK, implementation{name: "tadoku-api", handler: handler})
		})
	}
}

func withFliptUnavailable(t *testing.T, next http.Handler) http.Handler {
	serialtest.Require(t, "Flipt unavailability")
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		flipt.SetUnavailable(true)
		defer flipt.SetUnavailable(false)
		next.ServeHTTP(response, request)
	})
}
