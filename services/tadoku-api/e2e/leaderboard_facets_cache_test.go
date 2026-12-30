package e2e_test

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// TestLeaderboardFacetsAreCachedUntilTheBoardChanges reads the filter counts of the running contest, the year and all
// time on testdata/ContestLogCopies. A tag-only edit keeps each board's version, so every spelling of a filter that was
// read before it is served the counts from before the edit, while a filter not yet read shows the new tag. A new log
// changes every board's version, so the next read of the same filters counts both the edit and the log. Each pair of
// spellings names one filter twice: order, case, spaces and repeats must not matter.
func TestLeaderboardFacetsAreCachedUntilTheBoardChanges(t *testing.T) {
	t.Parallel()
	tokens, err := loadCast(nil)
	if err != nil {
		t.Fatal(err)
	}
	s := newFixtureScenario(t)
	s.seedFixtures(t, map[string][]string{primaryRole: {"testdata/ContestLogCopies/setup.sql"}}, nil,
		[]string{filepath.Join(journeysDir, "relationships.json")})
	s.clock.Set(fixtureInstant)

	send := func(as member, method, path, body string) string {
		t.Helper()
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Host = "api.test"
		if body != "" {
			request.Header.Set("Content-Type", "application/json")
		}
		response := s.serveFixture(t, api.handler, request, tokens[as])
		if response.Code >= http.StatusMultipleChoices {
			t.Fatalf("%s %s = %d %s", method, path, response.Code, response.Body)
		}
		return response.Body.String()
	}

	boards := []struct {
		name, facets string
	}{
		{"contest", "/immersion/contests/" + copiesRunningContest + "/leaderboard/facets"},
		{"yearly", "/immersion/leaderboard/yearly/2026/facets"},
		{"all time", "/immersion/leaderboard/global/facets"},
	}
	spellings := [][2]string{
		{"", ""},
		{
			"?language=jpn&language=eng&tag=manga&tag=anime",
			"?tag=%20Anime&tag=MANGA&language=eng&language=jpn&tag=manga",
		},
	}

	before := map[string]string{}
	for _, board := range boards {
		for _, spelling := range spellings {
			body := send(guest, http.MethodGet, board.facets+spelling[0], "")
			if strings.Contains(body, `"zine"`) {
				t.Fatalf("%s %q already counts zine: %s", board.name, spelling[0], body)
			}
			before[board.name+spelling[0]] = body
		}
	}

	send(user, http.MethodPut, "/immersion/logs/d0000000-0000-4000-8000-0000000000d1",
		`{"duration_seconds":600,"tags":["manga","zine"]}`)

	for _, board := range boards {
		for _, spelling := range spellings {
			if got := send(guest, http.MethodGet, board.facets+spelling[1], ""); got != before[board.name+spelling[0]] {
				t.Errorf("%s %q after a tag-only edit:\n got %s\nwant the cached %s",
					board.name, spelling[1], got, before[board.name+spelling[0]])
			}
		}
		if got := send(guest, http.MethodGet, board.facets+"?activity=2", ""); !strings.Contains(got, `"zine"`) {
			t.Errorf("%s with a filter not read before the edit does not count zine: %s", board.name, got)
		}
	}

	send(user, http.MethodPost, "/immersion/logs", `{"registration_ids":["e0000000-0000-4000-8000-0000000000d1"],`+
		`"language_code":"eng","activity_id":2,"duration_seconds":300,"tags":["novel"]}`)

	for _, board := range boards {
		got := send(guest, http.MethodGet, board.facets, "")
		if !strings.Contains(got, `"zine"`) || !strings.Contains(got, `"novel"`) {
			t.Errorf("%s after a new log should count both the edit and the log: %s", board.name, got)
		}
	}

	send(user, http.MethodPut, "/immersion/logs/d0000000-0000-4000-8000-0000000000d1",
		`{"duration_seconds":600,"tags":["manga","weekly"]}`)
	s.clock.Advance(time.Minute)
	for _, board := range boards {
		got := send(guest, http.MethodGet, board.facets, "")
		if !strings.Contains(got, `"weekly"`) || strings.Contains(got, `"zine"`) {
			t.Errorf("%s still serves stale tags after one minute: %s", board.name, got)
		}
	}
}
