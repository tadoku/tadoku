package e2e_test

import (
	"net/http"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
)

// TestOAuthAccountAppsJourney manages an app in Your apps, answers an authorize request, enters an unknown device
// code and removes a connection in Connected apps with oauth-apps on for both owners. TestOAuthAccountApps covers the
// refusals through Oathkeeper. The scenario's test tenant queues no Discord notice for the created app;
// TestOAuthAppNotice covers production.
func TestOAuthAccountAppsJourney(t *testing.T) {
	runScenarioJourneyWithSetup(t, api.handler, "OAuthAccountApps", func(t *testing.T, s *fixtureScenario) {
		for _, owner := range []string{"11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"} {
			if err := flipt.Grant(s.tenant(t, primaryRole).Key(), featureflags.OauthApps, owner); err != nil {
				t.Fatal(err)
			}
		}
	}, nil, []step{
		{request: "no_apps", as: guest, want: http.StatusOK},
		{request: "create_without_scopes", as: guest, want: http.StatusBadRequest},
		{request: "create", as: guest, want: http.StatusCreated},
		{request: "find", as: guest, want: http.StatusOK},
		{request: "update_wildcard", as: guest, want: http.StatusBadRequest},
		{request: "update", as: guest, want: http.StatusOK},
		{request: "secret_without_one", as: guest, want: http.StatusConflict},
		{request: "list", as: guest, want: http.StatusOK},
		{request: "connections", as: guest, want: http.StatusOK},
		{request: "authorize", as: guest, want: http.StatusOK},
		{request: "authorize_plain", as: guest, want: http.StatusOK},
		{request: "authorize_unknown_app", as: guest, want: http.StatusBadRequest},
		{request: "authorize_deny", as: guest, want: http.StatusOK},
		{request: "decide_unknown_app", as: guest, want: http.StatusBadRequest},
		{request: "remove_connection", as: guest, want: http.StatusNoContent},
		{request: "connections_after_removal", as: guest, want: http.StatusOK},
		{request: "remove_again", as: guest, want: http.StatusNotFound},
		{request: "delete", as: guest, want: http.StatusNoContent},
		{request: "deleted", as: guest, want: http.StatusNotFound},
		{request: "someone_elses_app", as: guest, want: http.StatusNotFound},
		{request: "device_unknown_code", as: guest, want: http.StatusBadRequest},
		{request: "decide_unknown_device_code", as: guest, want: http.StatusBadRequest},
		{verify: "no_app_notice"},
		{request: "deleted_profile", as: guest, want: http.StatusNotFound},
		{request: "published_profile", as: guest, want: http.StatusOK},
		{request: "attribute_disconnected", as: guest, want: http.StatusNotFound},
		{request: "authorize_write", as: guest, want: http.StatusOK},
		{request: "device_read", as: guest, want: http.StatusOK},
		{request: "device_write", as: guest, want: http.StatusOK},
	})
}
