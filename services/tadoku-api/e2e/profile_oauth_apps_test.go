package e2e_test

import (
	"net/http"
	"path/filepath"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
)

// TestProfileOAuthApps checks the admin Applications operations' refusals with oauth-apps on for Reader One: a guest
// gets 401 and an account that is not an administrator 403.
func TestProfileOAuthApps(t *testing.T) {
	t.Parallel()
	impl := implementation{name: "tadoku-api", handler: api.handler}
	for _, operation := range []string{"ProfileOAuthAppList", "ProfileOAuthAppFind", "ProfileOAuthAppModerate"} {
		for _, test := range []struct {
			want        int
			description []string
		}{
			{want: http.StatusUnauthorized, description: []string{"guest"}},
			{want: http.StatusForbidden, description: []string{"non", "admin"}},
		} {
			name := APITestName(operation, test.want, test.description...)
			t.Run(name, func(t *testing.T) {
				t.Parallel()
				s := newFixtureScenario(t)
				err := flipt.Grant(s.tenant(t, primaryRole).Key(), featureflags.OauthApps,
					"11111111-1111-4111-8111-111111111111")
				if err != nil {
					t.Fatal(err)
				}
				s.runCase(t, filepath.Join("testdata", name), test.want, fixtureInstant, impl)
			})
		}
	}
}

// TestOAuthAdminAppsJourney approves, suspends and deletes an app on the admin Applications page with oauth-apps on
// for Admin One. TestOAuthAdminApps covers the effect of each action on the app's tokens and sign-ins.
func TestOAuthAdminAppsJourney(t *testing.T) {
	runScenarioJourneyWithSetup(t, api.handler, "OAuthAdminApps", func(t *testing.T, s *fixtureScenario) {
		err := flipt.Grant(s.tenant(t, primaryRole).Key(), featureflags.OauthApps,
			"22222222-2222-4222-8222-222222222222")
		if err != nil {
			t.Fatal(err)
		}
	}, nil, []step{
		{request: "list", as: admin, want: http.StatusOK},
		{request: "approve", as: admin, want: http.StatusNoContent},
		{request: "suspend", as: admin, want: http.StatusNoContent},
		{request: "suspended", as: admin, want: http.StatusOK},
		{request: "approve_suspended", as: admin, want: http.StatusConflict},
		{request: "delete", as: admin, want: http.StatusNoContent},
		{request: "deleted", as: admin, want: http.StatusNotFound},
	})
}
