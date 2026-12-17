package e2e_test

import (
	"net/http"
	"testing"
)

// TestIdentityOAuthHidden proves that Your apps and Connected apps do not exist while oauth-apps is off, before any
// session, path or body is read. TestOAuthAccountApps covers them with the flag on.
func TestIdentityOAuthHidden(t *testing.T) {
	t.Parallel()
	for _, description := range []string{
		"app_list",
		"app_create",
		"app_find",
		"app_update",
		"app_delete",
		"app_secret",
		"connection_list",
		"connection_delete",
		"authorization_find",
		"authorization_decide",
		"device_find",
		"device_decide",
	} {
		name := APITestName("IdentityOAuthHidden", http.StatusNotFound, description)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, http.StatusNotFound, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
