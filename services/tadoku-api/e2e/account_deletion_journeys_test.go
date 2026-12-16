package e2e_test

import (
	"net/http"
	"testing"
)

func TestAccountDeletionSelfServiceJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "AccountDeletion", nil, []step{
		{request: "running_leaderboard_before", as: guest, want: http.StatusOK},
		{request: "delete_account", as: guest, want: http.StatusAccepted},
		{request: "session_after_request", as: guest, want: http.StatusOK},
		{request: "repeat_request", as: guest, want: http.StatusUnauthorized},
		{verify: "filed"},
		{job: "run_worker"},
		{verify: "deleted"},
		{verify: "jobs"},
		{verify: "contest_events"},
		{verify: "audit"},
		{verify: "emails"},
		{request: "running_leaderboard_after", as: guest, want: http.StatusOK},
		{request: "finished_leaderboard_after", as: guest, want: http.StatusOK},
	})
}

func TestAccountDeletionRefusalsJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "AccountDeletionRefusals", nil, []step{
		{request: "guest", as: guest, want: http.StatusUnauthorized},
		{request: "guest_malformed_address", as: guest, want: http.StatusUnauthorized},
		{request: "stale_session", as: guest, want: http.StatusUnauthorized},
		{request: "missing_email", as: guest, want: http.StatusBadRequest},
		{request: "malformed_email", as: guest, want: http.StatusBadRequest},
		{request: "display_address", as: guest, want: http.StatusBadRequest},
		{request: "another_address", as: guest, want: http.StatusBadRequest},
		{request: "foreign_origin", as: guest, want: http.StatusForbidden},
		{request: "non_json", as: guest, want: http.StatusBadRequest},
		{request: "administrator", as: guest, want: http.StatusConflict},
		{request: "banned_user", as: guest, want: http.StatusConflict},
		{verify: "unchanged"},
	})
}

// TestAccountDeletionEndedContestRanksJourney proves decision 13 of the leaderboard filters design: deleting an
// account that ranks mid-board in an ended contest leaves every score and rank on its unfiltered, language and
// activity boards unchanged. The account leaves only the contest's tag-filtered boards, since deletion clears its tags.
func TestAccountDeletionEndedContestRanksJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "AccountDeletionEndedContestRanks", nil, []step{
		{request: "finished_board_before", as: guest, want: http.StatusOK},
		{request: "eng_board_before", as: guest, want: http.StatusOK},
		{request: "jpn_board_before", as: guest, want: http.StatusOK},
		{request: "activity_1_board_before", as: guest, want: http.StatusOK},
		{request: "activity_2_board_before", as: guest, want: http.StatusOK},
		{request: "tag_board_before", as: guest, want: http.StatusOK},
		{request: "delete_account", as: guest, want: http.StatusAccepted},
		{job: "run_worker"},
		{request: "finished_board_after", as: guest, want: http.StatusOK},
		{request: "eng_board_after", as: guest, want: http.StatusOK},
		{request: "jpn_board_after", as: guest, want: http.StatusOK},
		{request: "activity_1_board_after", as: guest, want: http.StatusOK},
		{request: "activity_2_board_after", as: guest, want: http.StatusOK},
		{request: "tag_board_after", as: guest, want: http.StatusOK},
	})
}
