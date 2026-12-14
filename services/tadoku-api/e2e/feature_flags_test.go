package e2e_test

import (
	"net/http"
	"testing"
)

func TestImmersionFeatureFlagDecisions(t *testing.T) {
	name := APITestName("ImmersionFeatureFlagDecisions", http.StatusOK, "user", "safe", "default")
	t.Run(name, func(t *testing.T) {
		runCase(t, api, name, http.StatusOK, implementation{name: "tadoku-api", handler: api.handler})
	})
}
