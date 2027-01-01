package e2e_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
)

func moderationRequests(t *testing.T, s *fixtureScenario) func(member, string, string, string, int) string {
	return func(as member, method, path, body string, want int) string {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		got := s.serve(t, primaryRole, as, req)
		if got.Code != want || (want == http.StatusNotFound && got.Body.Len() != 0) {
			t.Fatalf("%s %s as %s got %d (%d bytes), want %d", method, path, as, got.Code, got.Body.Len(), want)
		}
		return got.Body.String()
	}
}

func TestModerationOwners(t *testing.T) {
	t.Parallel()
	const dir = "testdata/ModerationContestList"
	const list = "/immersion/admin/contests"
	const public = "f0000000-0000-4000-8000-000000000001"
	const private = "f0000000-0000-4000-8000-000000000002"
	const official = "f0000000-0000-4000-8000-000000000005"
	const workspace = list + "/" + private + "/moderation"
	const participant = workspace + "/participants/11111111-1111-4111-8111-111111111111"
	const entry = participant + "/logs/d0000000-0000-4000-8000-000000000002"
	s := newFixtureScenario(t)
	s.seed(t, primaryRole, tenantSeed{
		relationships: []string{"testdata/ScenarioIsolation/relationships.json"},
		finalize: []string{
			dir + "/finalize.sql",
			"testdata/ModerationParticipantList/finalize.sql",
			dir + "/owners.sql",
		},
	})
	send := moderationRequests(t, s)
	const participants = workspace + "/participants"
	send(user, http.MethodGet, participants, "", http.StatusNotFound)
	accounts := append(moderationAccounts(t, dir), "44444444-4444-4444-8444-444444444444")
	if err := flipt.Grant(s.tenant(t, primaryRole).Key(), featureflags.ContestModeration, accounts...); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		as         member
		own, other string
	}{{user, private, public}, {user2, public, private}} {
		page := send(tc.as, http.MethodGet, list+"?official=false&page_size=1", "", http.StatusOK)
		if !strings.Contains(page, tc.own) ||
			!strings.Contains(page, `"total_size":1`) ||
			!strings.Contains(page, `"next_page_token":""`) {
			t.Errorf("expected only %s on %s's list, got %s", tc.own, tc.as, page)
		}
		send(tc.as, http.MethodGet, list+"/"+tc.own+"/moderation/participants", "", http.StatusOK)
		send(tc.as, http.MethodGet, list+"/"+tc.other+"/moderation/participants", "", http.StatusNotFound)
	}

	if got := send(user, http.MethodGet, list, "", http.StatusOK); !strings.Contains(got, `"total_size":0`) {
		t.Errorf("official contests shown to organizer: %s", got)
	}
	if got := send(admin, http.MethodGet, list, "", http.StatusOK); !strings.Contains(got, official) {
		t.Errorf("official contest missing for admin: %s", got)
	}
	send(user, http.MethodGet, list+"/"+official+"/moderation/participants", "", http.StatusNotFound)
	send(admin, http.MethodGet, list+"/"+official+"/moderation/participants", "", http.StatusOK)
	const detach = "/immersion/contests/" + official + "/moderation/detach/d0000000-0000-4000-8000-000000000002"
	send(user, http.MethodPost, detach, `{"reason":"Not an admin"}`, http.StatusForbidden)

	const preview = participant + "/registration-preview?language=jpn"
	for _, path := range []string{workspace + "/audit", participant + "/logs", entry + "/original", preview} {
		send(user2, http.MethodGet, path, "", http.StatusNotFound)
	}
	send(user2, http.MethodPost, entry+"/score-preview", `{"duration_seconds":150,"tags":[]}`, http.StatusNotFound)

	const revision = "1867d3c5afdd8fe3bc121b892df540366ff4b1fb64d36d378dc248b4f3eb0ffa"
	const body = `{"language_codes":["jpn"],"revision":"` + revision + `"}`
	impl := implementation{name: "tadoku-api", handler: api.handler}
	const golden = "testdata/ModerationRegistrationPreview/200_drop_english"
	s.checkCase(t, golden, http.StatusOK, impl)
	send(user2, http.MethodPut, participant+"/registration", body, http.StatusNotFound)
	s.checkCase(t, golden, http.StatusOK, impl)
	send(user, http.MethodPut, participant+"/registration", body, http.StatusNoContent)
}
