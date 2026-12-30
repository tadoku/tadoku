package e2e_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestContestCreatePermissionCheck(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"old", "account", "under", "limit"}, want: http.StatusOK},
		{description: []string{"exact", "one", "month", "account", "age"}, want: http.StatusOK},
		{description: []string{"young", "account"}, want: http.StatusForbidden},
		{description: []string{"yearly", "quota", "reached"}, want: http.StatusForbidden},
		{description: []string{"admin", "bypasses", "age", "and", "quota"}, want: http.StatusOK},
		{description: []string{"missing", "identity"}, want: http.StatusNotFound},
		{description: []string{"guest", "subject"}, want: http.StatusUnauthorized},
	}

	for _, test := range tests {
		name := APITestName("ContestCreatePermissionCheck", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}

func TestContestCreationAfter28Days(t *testing.T) {
	t.Parallel()
	const role = "creator"
	s := newScenario(t, role)
	s.seed(t, role, tenantSeed{})
	writeTenantRows(t, s.tenant(t, role).String(),
		"update accounts set created_at = '2026-03-02 12:00:00Z' where user_id = $1", scenarioCast[user].subject)

	const contest = `{"title":"April reading","contest_start":"2026-04-10","contest_end":"2026-04-30",
		"registration_end":"2026-04-10","activity_type_id_allow_list":[1]}`
	for _, test := range []struct {
		at   string
		want int
	}{
		{"2026-03-30T11:59:59Z", http.StatusForbidden},
		{"2026-03-30T12:00:00Z", http.StatusOK},
		{"2026-03-31T12:00:00Z", http.StatusOK},
		{"2026-04-01T12:00:00Z", http.StatusOK},
	} {
		t.Run(test.at, func(t *testing.T) {
			at, err := time.Parse(time.RFC3339, test.at)
			if err != nil {
				t.Fatal(err)
			}
			s.clock.Set(at)
			check := httptest.NewRequest(http.MethodGet, "/immersion/contests/create-permissions", nil)
			requireBody(t, s.serve(t, role, user, check), test.want, "")

			create := httptest.NewRequest(http.MethodPost, "/immersion/contests", strings.NewReader(contest))
			create.Header.Set("Content-Type", "application/json")
			requireBody(t, s.serve(t, role, user, create), test.want, "")
		})
	}
}
