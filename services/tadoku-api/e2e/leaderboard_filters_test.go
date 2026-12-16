package e2e_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"path/filepath"
	"slices"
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
			description: []string{"ended", "contest", "frozen", "tags"},
			want:        http.StatusOK,
		},
		{
			operation:   "ImmersionContestFetchLeaderboardFacets",
			description: []string{"tag", "on", "ended", "contest"},
			want:        http.StatusOK,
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

// TestImmersionContestLeaderboardFiltersAgreeWithContestProfiles checks, on a running contest and on an ended one whose
// tags were edited after the end, that every filtered contest board lists exactly the participants whose contest
// profile summary has a matching log, each with the summary's score, and that the participant's contest log list holds
// the same logs, each showing the tags the board matched in the list and in its single contest log view.
func TestImmersionContestLeaderboardFiltersAgreeWithContestProfiles(t *testing.T) {
	t.Parallel()

	for _, board := range []struct {
		name    string
		contest string
		filters []string
	}{
		{
			name:    "200_tag_filtered",
			contest: "/immersion/contests/f1111111-1111-4111-8111-111111111111",
			filters: []string{
				"tag=podcast",
				"tag=book&tag=manga",
				"activity=1",
				"language=jpn&language=eng&activity=2",
				"language=eng&tag=podcast",
				"tag=nothing",
			},
		},
		{
			name:    "200_tag_on_ended_contest",
			contest: "/immersion/contests/f5555555-5555-4555-8555-555555555555",
			filters: []string{"tag=podcast", "tag=anime", "tag=book&tag=manga", "activity=2", "language=eng&tag=anime"},
		},
	} {
		t.Run(board.name, func(t *testing.T) {
			t.Parallel()
			checkContestFiltersAgree(t, filepath.Join("testdata", "ImmersionContestFetchLeaderboard", board.name),
				board.contest, board.filters)
		})
	}
}

func checkContestFiltersAgree(t *testing.T, directory, contest string, filters []string) {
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
	if len(everyone.Entries) < 3 {
		t.Fatalf("unfiltered board lists %d participants, want at least the fixture's 3", len(everyone.Entries))
	}
	for _, filters := range filters {
		t.Run(filters, func(t *testing.T) {
			query, err := url.ParseQuery(filters)
			if err != nil {
				t.Fatal(err)
			}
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

				var list struct {
					Logs []struct {
						ID    string   `json:"id"`
						Score float64  `json:"score"`
						Tags  []string `json:"tags"`
					} `json:"logs"`
					TotalSize int `json:"total_size"`
				}
				get(t, contest+"/logs?page_size=100&user_id="+participant.UserID+"&"+filters, &list)

				listScore := 0.0
				for _, log := range list.Logs {
					listScore += log.Score
					if tags := query["tag"]; len(tags) > 0 && !slices.ContainsFunc(log.Tags, func(tag string) bool {
						return slices.Contains(tags, tag)
					}) {
						t.Errorf("log %s is listed under %v with tags %v", log.ID, tags, log.Tags)
					}
					var view struct {
						Tags []string `json:"tags"`
					}
					get(t, contest+"/logs/"+log.ID, &view)
					if !slices.Equal(view.Tags, log.Tags) {
						t.Errorf(
							"log %s: contest log view has tags %v, contest log list %v",
							log.ID,
							view.Tags,
							log.Tags,
						)
					}
				}
				if list.TotalSize != summary.LogCount || listScore != summary.Score {
					t.Errorf(
						"participant %s: contest log list has %d logs scoring %v; profile summary has %d scoring %v",
						participant.UserID,
						list.TotalSize,
						listScore,
						summary.LogCount,
						summary.Score,
					)
				}
			}
		})
	}
}
