package e2e_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"path/filepath"
	"testing"
)

func TestImmersionLeaderboardFacets(t *testing.T) {
	t.Parallel()

	tests := []struct {
		operation   string
		description []string
		want        int
	}{
		{operation: "ImmersionContestFetchLeaderboardFacets", description: []string{"unfiltered"}, want: http.StatusOK},
		{
			operation:   "ImmersionContestFetchLeaderboardFacets",
			description: []string{"counted", "under", "the", "other", "filters"},
			want:        http.StatusOK,
		},
		{
			operation:   "ImmersionContestFetchLeaderboardFacets",
			description: []string{"ended", "contest", "without", "tags"},
			want:        http.StatusOK,
		},
		{
			operation:   "ImmersionContestFetchLeaderboardFacets",
			description: []string{"tag", "on", "ended", "contest"},
			want:        http.StatusBadRequest,
		},
		{
			operation:   "ImmersionContestFetchLeaderboardFacets",
			description: []string{"missing", "contest"},
			want:        http.StatusNotFound,
		},
		{
			operation:   "ImmersionFetchLeaderboardFacetsForYear",
			description: []string{"counted", "under", "the", "other", "filters"},
			want:        http.StatusOK,
		},
		{
			operation:   "ImmersionFetchLeaderboardFacetsGlobal",
			description: []string{"activity", "and", "tag", "filtered"},
			want:        http.StatusOK,
		},
		{operation: "ImmersionFetchLeaderboardFacetsForYear", description: []string{"unfiltered"}, want: http.StatusOK},
		{
			operation:   "ImmersionFetchLeaderboardFacetsForYear",
			description: []string{"zero", "year"},
			want:        http.StatusBadRequest,
		},
		{
			operation:   "ImmersionFetchLeaderboardFacetsGlobal",
			description: []string{"unknown", "activity"},
			want:        http.StatusBadRequest,
		},
		{
			operation:   "ImmersionFetchLeaderboardFacetsGlobal",
			description: []string{"counted", "under", "the", "other", "filters"},
			want:        http.StatusOK,
		},
	}
	for _, test := range tests {
		name := APITestName(test.operation, test.want, test.description...)
		runLeaderboardCase(t, name, test.want, "", "")
	}
}

// TestImmersionContestLeaderboardFiltersAgreeWithContestProfiles checks that every filtered contest board lists exactly
// the participants whose contest profile summary has a matching log, each with the summary's score.
func TestImmersionContestLeaderboardFiltersAgreeWithContestProfiles(t *testing.T) {
	t.Parallel()

	const contest = "/immersion/contests/f1111111-1111-4111-8111-111111111111"
	directory := filepath.Join("testdata", "ImmersionContestFetchLeaderboard", "200_tag_filtered")
	s := newFixtureScenario(t)
	s.seedFixtures(t, map[string][]string{primaryRole: {filepath.Join(directory, "setup.sql")}}, nil, nil)
	s.clock.Set(fixtureInstant)
	impl := implementation{name: "tadoku-api", handler: api.handler}

	get := func(t *testing.T, path string, response any) {
		t.Helper()
		request := readHTTPRequest(t, directory)
		defer request.Body.Close()
		target, err := url.Parse(path)
		if err != nil {
			t.Fatal(err)
		}
		request.URL, request.RequestURI = target, path
		recorder := s.serveFixture(t, impl.handler, request, "")
		if recorder.Code != http.StatusOK {
			t.Fatalf("GET %s = %d %s", path, recorder.Code, recorder.Body)
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), response); err != nil {
			t.Fatalf("decode GET %s: %v", path, err)
		}
	}
	type board struct {
		Entries []struct {
			UserID string  `json:"user_id"`
			Score  float64 `json:"score"`
		} `json:"entries"`
	}

	var everyone board
	get(t, contest+"/leaderboard?page_size=100", &everyone)
	if len(everyone.Entries) < 4 {
		t.Fatalf("unfiltered board lists %d participants, want the fixture's 4", len(everyone.Entries))
	}
	for _, filters := range []string{
		"tag=podcast",
		"tag=book&tag=manga",
		"activity=1",
		"language=jpn&language=eng&activity=2",
		"language=eng&tag=podcast",
		"tag=nothing",
	} {
		t.Run(filters, func(t *testing.T) {
			var filtered board
			get(t, contest+"/leaderboard?page_size=100&"+filters, &filtered)
			scores := map[string]float64{}
			for _, entry := range filtered.Entries {
				scores[entry.UserID] = entry.Score
			}

			for _, participant := range everyone.Entries {
				var summary struct {
					Score    float64 `json:"score"`
					LogCount int     `json:"log_count"`
				}
				get(t, contest+"/profile/"+participant.UserID+"/summary?"+filters, &summary)
				score, listed := scores[participant.UserID]
				if listed != (summary.LogCount > 0) || score != summary.Score {
					t.Errorf("participant %s: board lists %t with %v; profile summary has %d logs scoring %v",
						participant.UserID, listed, score, summary.LogCount, summary.Score)
				}
			}
		})
	}
}
