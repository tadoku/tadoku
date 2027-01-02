package e2e_test

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
)

type recordedRoutes struct {
	*http.ServeMux
	patterns []string
}

func (r *recordedRoutes) HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request)) {
	r.ServeMux.HandleFunc(pattern, handler)
	r.patterns = append(r.patterns, pattern)
}

func contestModerationRoutes(t *testing.T) (*http.ServeMux, []string) {
	t.Helper()

	rec := &recordedRoutes{ServeMux: http.NewServeMux()}
	openapi.HandlerWithOptions(nil, openapi.StdHTTPServerOptions{BaseRouter: rec})

	var routes []string
	for _, pattern := range rec.patterns {
		_, route, ok := strings.Cut(pattern, " ")
		if !ok {
			continue
		}
		if strings.HasPrefix(route, "/immersion/admin/contests") ||
			(strings.HasPrefix(route, "/immersion/contests/") && strings.Contains(route, "/moderation")) {
			routes = append(routes, pattern)
		}
	}
	if len(routes) == 0 {
		t.Fatal("found no contest moderation routes in generated OpenAPI router")
	}
	slices.Sort(routes)
	return rec.ServeMux, routes
}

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
	const missing = "f0000000-0000-4000-8000-000000000099"
	const participantPath = "/moderation/participants/11111111-1111-4111-8111-111111111111"
	const logPath = "/logs/d0000000-0000-4000-8000-000000000002"
	const workspace = list + "/" + private + "/moderation"
	const participant = list + "/" + private + participantPath
	const entry = participant + logPath

	mux, routes := contestModerationRoutes(t)
	covered := make(map[string]bool, len(routes))
	record := func(method, path string) {
		t.Helper()
		_, pattern := mux.Handler(httptest.NewRequest(method, path, nil))
		if pattern == "" {
			t.Fatalf("request %s %s matched no OpenAPI route", method, path)
		}
		covered[pattern] = true
	}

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
	deny := func(as member, method, path, body string, want int) {
		t.Helper()
		send(as, method, path, body, want)
		record(method, path)
	}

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
		deny(tc.as, http.MethodGet, list+"/"+tc.other+"/moderation/participants", "", http.StatusNotFound)
	}
	send(user, http.MethodGet, list+"/"+missing+"/moderation/participants", "", http.StatusNotFound)

	if got := send(user, http.MethodGet, list, "", http.StatusOK); !strings.Contains(got, `"total_size":0`) {
		t.Errorf("official contests shown to organizer: %s", got)
	}
	if got := send(admin, http.MethodGet, list, "", http.StatusOK); !strings.Contains(got, official) {
		t.Errorf("official contest missing for admin: %s", got)
	}
	record(http.MethodGet, list)

	deny(user, http.MethodGet, list+"/"+official+"/moderation/participants", "", http.StatusNotFound)
	send(admin, http.MethodGet, list+"/"+official+"/moderation/participants", "", http.StatusOK)

	const detachPrefix = "/immersion/contests/"
	const detachSuffix = "/moderation/detach/d0000000-0000-4000-8000-000000000002"
	deny(user, http.MethodPost, detachPrefix+official+detachSuffix, `{"reason":"Not an admin"}`, http.StatusForbidden)
	deny(user, http.MethodPost, detachPrefix+public+detachSuffix, `{"reason":"Wrong owner"}`, http.StatusForbidden)
	deny(user2, http.MethodPost, detachPrefix+private+detachSuffix, `{"reason":"Wrong owner"}`, http.StatusNotFound)
	send(user2, http.MethodPost, detachPrefix+missing+detachSuffix, `{"reason":"Missing"}`, http.StatusNotFound)

	const preview = participant + "/registration-preview?language=jpn"
	for _, path := range []string{workspace + "/audit", participant + "/logs", entry + "/original", preview} {
		deny(user2, http.MethodGet, path, "", http.StatusNotFound)
	}
	const scoreInput = `{"duration_seconds":150,"tags":[]}`
	deny(user2, http.MethodPost, entry+"/score-preview", scoreInput, http.StatusNotFound)

	impl := implementation{name: "tadoku-api", handler: api.handler}
	const scoreGolden = "testdata/ModerationScorePreview/200_duration"
	const scoreRevision = "c8cfdf7ff0a1eae8e24cee7d09d5db1f39792dbd658274d8d81f7e1f64fea105"
	const correction = `{"duration_seconds":150,"tags":[],"revision":"` + scoreRevision + `"}`
	s.checkCase(t, scoreGolden, http.StatusOK, impl)
	deny(user2, http.MethodPut, entry, correction, http.StatusNotFound)
	s.checkCase(t, scoreGolden, http.StatusOK, impl)

	const revision = "1867d3c5afdd8fe3bc121b892df540366ff4b1fb64d36d378dc248b4f3eb0ffa"
	const body = `{"language_codes":["jpn"],"revision":"` + revision + `"}`
	const golden = "testdata/ModerationRegistrationPreview/200_drop_english"
	s.checkCase(t, golden, http.StatusOK, impl)
	deny(user2, http.MethodPut, participant+"/registration", body, http.StatusNotFound)
	s.checkCase(t, golden, http.StatusOK, impl)
	send(user, http.MethodPut, participant+"/registration", body, http.StatusNoContent)
	const privateDetach = detachPrefix + private + "/moderation/detach/"
	send(user, http.MethodPost, privateDetach+"d0000000-0000-4000-8000-000000000001", `{"reason":"Owner"}`,
		http.StatusOK)
	send(admin, http.MethodPost, privateDetach+"d0000000-0000-4000-8000-000000000003", `{"reason":"Admin"}`,
		http.StatusOK)

	for _, route := range routes {
		if !covered[route] {
			t.Errorf("contest moderation route %q is not covered by two-owner checks", route)
		}
	}
}
