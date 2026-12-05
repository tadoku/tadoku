package e2e_test

import (
	"net/http"
	"testing"
)

func TestIdentityGuestRefusalsJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "IdentityGuestRefusals", nil, []step{
		{request: "registration_malformed", as: guest, want: http.StatusBadRequest},
		{request: "recovery_malformed", as: guest, want: http.StatusBadRequest},
		{request: "profile_without_session", as: guest, want: http.StatusUnauthorized},
		{request: "password_without_session", as: guest, want: http.StatusUnauthorized},
		{request: "logout_without_session", as: guest, want: http.StatusNoContent},
	})
}
