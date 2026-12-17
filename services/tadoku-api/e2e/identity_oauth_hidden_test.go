package e2e_test

import (
	"net/http"
	"testing"
)

// TestIdentityOAuthHidden proves that Your apps, Connected apps and the admin Applications operations do not exist
// while oauth-apps is off, before any session, path or body is read. TestOAuthAccountApps and TestOAuthAdminApps
// cover them with the flag on.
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
		"admin_app_list",
		"admin_app_find",
		"admin_app_moderate",
	} {
		name := APITestName("IdentityOAuthHidden", http.StatusNotFound, description)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, http.StatusNotFound, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
