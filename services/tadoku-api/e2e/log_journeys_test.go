package e2e_test

import (
	"net/http"
	"testing"
	"time"
)

// TestContestTagsFreezeAtTheEndJourney proves that a contest's boards ignore log edits made after it ends: while a
// contest runs, retagging a log moves its tag-filtered contest board; after the contest ends, retagging the log and
// changing its duration leaves every contest board as it was, filtered and unfiltered, while the yearly board follows
// the edit.
func TestContestTagsFreezeAtTheEndJourney(t *testing.T) {
	ended := time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC)
	runScenarioJourney(t, api.handler, "ContestTagsFreeze", nil, []step{
		{request: "running_manga_board", as: guest, want: http.StatusOK},
		{request: "retag_while_running", as: user, want: http.StatusOK},
		{request: "running_manga_board_after", as: guest, want: http.StatusOK},
		{request: "running_anime_board_after", as: guest, want: http.StatusOK},
		{request: "ended_board", as: guest, want: http.StatusOK, at: ended},
		{request: "ended_anime_board", as: guest, want: http.StatusOK, at: ended},
		{request: "yearly_board", as: guest, want: http.StatusOK, at: ended},
		{request: "yearly_anime_board", as: guest, want: http.StatusOK, at: ended},
		{request: "edit_after_end", as: user, want: http.StatusOK, at: ended},
		{request: "ended_board_after_edit", as: guest, want: http.StatusOK, at: ended},
		{request: "ended_anime_board_after_edit", as: guest, want: http.StatusOK, at: ended},
		{request: "ended_book_board_after_edit", as: guest, want: http.StatusOK, at: ended},
		{request: "yearly_board_after_edit", as: guest, want: http.StatusOK, at: ended},
		{request: "yearly_anime_board_after_edit", as: guest, want: http.StatusOK, at: ended},
		{request: "yearly_book_board_after_edit", as: guest, want: http.StatusOK, at: ended},
	})
}

func TestLogMutationJourney(t *testing.T) {
	end := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)
	runScenarioJourney(t, scoringEnabledHandler, "LogMutation", nil, []step{
		{request: "create", as: user, want: http.StatusOK, others: cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{verify: "tags_after_create"},
		{request: "read_created", as: user, want: http.StatusOK},
		{request: "update_at_contest_end", as: user, want: http.StatusOK, others: cast{user2: http.StatusForbidden, banned: http.StatusForbidden}, at: end},
		{request: "read_exact_end_update", as: user, want: http.StatusOK, at: end},
		{verify: "tags_after_update"},
		{request: "update_after_contest_end", as: admin, want: http.StatusOK, at: end.AddDate(0, 0, 1)},
		{request: "read_after_end", as: user, want: http.StatusOK, at: end.AddDate(0, 0, 1)},
		{verify: "tags_after_update_after_end"},
		{verify: "provenance_and_jobs"},
	})
}

func TestLeaderboardShowsACreatedLogOnTheNextReadJourney(t *testing.T) {
	var tenantKey string
	runScenarioJourneyWithSetup(t, scoringEnabledHandler, "LeaderboardNextRead", func(t *testing.T, s *fixtureScenario) {
		tenantKey = s.tenant(t, primaryRole).String()
		seedLeaderboardCache(t, tenantKey, "leaderboard:global", "hit")
	}, nil, []step{
		{request: "create_log", as: user, want: http.StatusOK},
		{request: "next_read_shows_the_log", as: guest, want: http.StatusOK},
	})
	if t.Failed() {
		return
	}
	if score := cachedLeaderboardScore(t, tenantKey, "leaderboard:global"); score != 10 {
		t.Errorf("rebuilt leaderboard cache score = %v, want 10", score)
	}
}

func TestLogCreateAtomicFailureJourney(t *testing.T) {
	runJourneyWithHandler(t, api, scoringEnabledHandler, "LogCreateAtomicFailure", []step{
		{request: "create_event_id_collision", as: user, want: http.StatusInternalServerError, others: cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "failed_log_missing", as: user, want: http.StatusNotFound},
		{verify: "rollback_keeps_user_sync"},
	})
}

func TestLogCreateValidationSyncJourney(t *testing.T) {
	runScenarioJourney(t, scoringEnabledHandler, "LogCreateValidationSync", nil, []step{
		{request: "reject_invalid", as: user, want: http.StatusBadRequest, others: cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{verify: "user_was_synchronized"},
		{request: "reject_unknown_language", as: user, want: http.StatusBadRequest},
		{verify: "unknown_language_log_absent"},
	})
}

func TestLogAttachmentAndDeleteJourney(t *testing.T) {
	runScenarioJourney(t, scoringEnabledHandler, "LogAttachmentAndDelete", nil, []step{
		{request: "create", as: user, want: http.StatusOK, others: cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "attach", as: user, want: http.StatusOK, others: cast{user2: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "read_attached", as: user, want: http.StatusOK},
		{request: "detach", as: user, want: http.StatusOK, others: cast{user2: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "read_detached", as: user, want: http.StatusOK},
		{request: "delete", as: user, want: http.StatusOK, others: cast{user2: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "deleted_missing", as: user, want: http.StatusNotFound},
		{verify: "effects"},
	})
}

func TestFrozenLogRefusalsJourney(t *testing.T) {
	runScenarioJourney(t, scoringEnabledHandler, "FrozenLogRefusals", nil, []step{
		{request: "update_refused", as: user, want: http.StatusConflict},
		{request: "registrations_refused", as: user, want: http.StatusConflict},
		{request: "delete_refused", as: user, want: http.StatusConflict},
		{request: "read_unchanged", as: user, want: http.StatusOK},
		{verify: "no_effects"},
	})
}

func TestLogOfficialEligibilityJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "LogOfficialEligibility", nil, []step{
		{request: "create_unofficial", as: user, want: http.StatusOK},
		{request: "create_official", as: user, want: http.StatusOK},
		{verify: "created"},
		{request: "attach_official", as: user, want: http.StatusOK},
		{verify: "attached"},
		{request: "detach_official", as: user, want: http.StatusOK},
		{verify: "detached"},
		{request: "moderate_detach_official", as: admin, want: http.StatusOK},
		{verify: "moderated"},
		{request: "reattach_official", as: user, want: http.StatusOK},
		{verify: "reattached"},
		{request: "remove_official_language", as: user, want: http.StatusOK},
		{verify: "language_removed"},
	})
}

func TestLogAttachmentAtomicFailureJourney(t *testing.T) {
	runScenarioJourney(t, scoringEnabledHandler, "LogAttachmentAtomicFailure", nil, []step{
		{request: "replace_event_id_collision", as: user, want: http.StatusInternalServerError},
		{request: "original_attachment_remains", as: user, want: http.StatusOK},
		{verify: "no_partial_effects"},
	})
}

func TestContestLogUnitAfterCloseJourney(t *testing.T) {
	closed := time.Date(2026, 10, 5, 12, 0, 0, 0, time.UTC)
	runScenarioJourney(t, api.handler, "ContestLogUnitAfterClose", nil, []step{
		{request: "create", as: user, want: http.StatusOK},
		{request: "update_unit_after_close", as: user, want: http.StatusOK, at: closed},
		{request: "read_contest_log", as: user, want: http.StatusOK, at: closed},
		{request: "list_contest_logs", as: user, want: http.StatusOK, at: closed},
		{request: "feed_has_only_submission", as: guest, want: http.StatusOK, at: closed},
	})
}

// Retrying does not extend the window. Failed replacement rolls back the key release.
func TestLogCreateIdempotencyJourney(t *testing.T) {
	expiry := fixtureInstant.Add(24 * time.Hour)
	runScenarioJourney(t, scoringEnabledHandler, "LogCreateIdempotency", nil, []step{
		{request: "create", as: user, want: http.StatusOK},
		{request: "repeat_returns_the_log", as: user, want: http.StatusOK},
		{request: "repeat_before_expiry", as: user, want: http.StatusOK, at: expiry.Add(-time.Second)},
		{request: "different_payload_refused", as: user, want: http.StatusConflict},
		{request: "other_user_same_key_creates_own_log", as: user2, want: http.StatusOK},
		{request: "create_without_key", as: user, want: http.StatusOK},
		{request: "create_without_key_again", as: user, want: http.StatusOK},
		{request: "owner_logs", as: user, want: http.StatusOK},
		{request: "contest_leaderboard", as: guest, want: http.StatusOK},
		{request: "contest_events", as: user, want: http.StatusOK},
		{verify: "stored_fingerprint_and_no_jobs"},
		{request: "delete", as: user, want: http.StatusOK},
		{request: "repeat_after_delete_creates_a_new_log", as: user, want: http.StatusOK},
		{request: "owner_logs_after_delete", as: user, want: http.StatusOK},
		{request: "invalid_replacement", as: user, want: http.StatusBadRequest, at: expiry},
		{verify: "failed_replacement_kept_key"},
		{request: "reuse_at_expiry", as: user, want: http.StatusOK, at: expiry},
		{request: "retry_replacement", as: user, want: http.StatusOK, at: expiry.Add(time.Minute)},
	})
}
