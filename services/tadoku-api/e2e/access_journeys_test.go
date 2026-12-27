package e2e_test

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
)

// Test safety: the trigger changes the suite database's schema, so the cleanup
// drops it before the next test writes to the table.
func failInserts(t *testing.T, table string) {
	t.Helper()
	serialtest.Require(t, "a schema fault")

	_, err := api.db.Pool.Exec(t.Context(), `create function fail_insert() returns trigger language plpgsql as $$
		begin
			raise exception 'injected insert failure' using errcode = 'disk_full';
		end
		$$;
		create trigger fail_insert before insert on `+table+` for each row execute function fail_insert()`)
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		_, err := api.db.Pool.Exec(ctx, `drop trigger fail_insert on `+table+`;
			drop function fail_insert()`)
		if err != nil {
			t.Error(err)
		}
	})
}

func TestAuthorizationVisibilityJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "AuthorizationVisibility", nil, []step{
		{
			request: "guest_role",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "user_role",
			as:      user,
			want:    http.StatusOK,
		},
		{
			request: "admin_role",
			as:      admin,
			want:    http.StatusOK,
		},
		{
			request: "banned_role_visible",
			as:      banned,
			want:    http.StatusOK,
		},
	})
}

func TestUserListingJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "UserListing", nil, []step{
		{
			request: "list_users",
			as:      admin,
			want:    http.StatusOK,
			others: cast{
				guest:  http.StatusUnauthorized,
				user:   http.StatusForbidden,
				banned: http.StatusForbidden,
			},
		},
		{
			request: "search_and_paginate",
			as:      admin,
			want:    http.StatusOK,
		},
	})
}

func TestUserModerationJourney(t *testing.T) {
	unbannedAt := fixtureInstant.Add(time.Minute)

	runScenarioJourney(t, api.handler, "UserModeration", nil, []step{
		{
			request: "users_before_ban",
			as:      admin,
			want:    http.StatusOK,
		},
		{
			request: "ban_user",
			as:      admin,
			want:    http.StatusOK,
			others: cast{
				guest:  http.StatusUnauthorized,
				user:   http.StatusForbidden,
				banned: http.StatusForbidden,
			},
		},
		{
			request: "users_after_ban",
			as:      admin,
			want:    http.StatusOK,
		},
		{
			request: "banned_role_visible",
			as:      user,
			want:    http.StatusOK,
		},
		{
			request: "banned_user_rejected",
			as:      user,
			want:    http.StatusForbidden,
		},
		{
			request: "ban_user_again",
			as:      admin,
			want:    http.StatusOK,
			at:      fixtureInstant.Add(30 * time.Second),
		},
		{
			request: "unban_user",
			as:      admin,
			want:    http.StatusOK,
			others: cast{
				guest:  http.StatusUnauthorized,
				user:   http.StatusForbidden,
				banned: http.StatusForbidden,
			},
			at: unbannedAt,
		},
		{
			request: "users_after_unban",
			as:      admin,
			want:    http.StatusOK,
			at:      unbannedAt,
		},
		{
			request: "unbanned_user_restored",
			as:      user,
			want:    http.StatusOK,
			at:      unbannedAt,
		},
		{
			request: "unban_user_again",
			as:      admin,
			want:    http.StatusOK,
			at:      unbannedAt.Add(30 * time.Second),
		},
		{
			request: "ban_admin_rejected",
			as:      admin,
			want:    http.StatusForbidden,
			at:      unbannedAt,
		},
		{
			verify: "moderation_audited",
			at:     unbannedAt,
		},
	})
}

func TestAdminAccountDeletionJourney(t *testing.T) {
	runJourneyWithSetup(t, api, api.handler, "AdminAccountDeletion", nil, contestEventUUIDs(), []step{
		{
			request: "finished_contest_leaderboard",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "running_contest_leaderboard",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "yearly_leaderboard",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "global_leaderboard",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "file_deletion",
			as:      admin,
			want:    http.StatusAccepted,
			others: cast{
				guest:  http.StatusUnauthorized,
				user:   http.StatusForbidden,
				banned: http.StatusForbidden,
			},
		},
		{
			request: "refile_refused",
			as:      admin,
			want:    http.StatusConflict,
		},
		{
			verify: "deletion_filed",
		},
		{
			job: "run_worker",
		},
		{
			request: "deleted_user_not_found",
			as:      admin,
			want:    http.StatusNotFound,
		},
		{
			verify: "account_deleted",
		},
		{
			verify: "deletion_recorded",
		},
		{
			verify: "others_untouched",
		},
		{
			verify: "finished_history_kept",
		},
		{
			request: "finished_contest_keeps_scores",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "running_contest_drops_user",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "yearly_leaderboard_drops_user",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "global_leaderboard_drops_user",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "organizer_shown_as_deleted",
			as:      user2,
			want:    http.StatusOK,
		},
		{
			request: "running_contest_withdrawals",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "finished_contest_updates",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "users_after_deletion",
			as:      admin,
			want:    http.StatusOK,
		},
		{
			request: "deleted_user_read_only",
			as:      admin,
			want:    http.StatusOK,
		},
	})
}

func TestAccountDeletionEndsAccessJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "AccountDeletionEndsAccess", nil, []step{
		{
			request: "session_before_filing",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "file_deletion",
			as:      admin,
			want:    http.StatusAccepted,
		},
		{
			request: "session_after_filing",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "login_refused",
			as:      guest,
			want:    http.StatusUnauthorized,
		},
		{
			request: "recovery_refused",
			as:      guest,
			want:    http.StatusBadRequest,
		},
		{
			request: "log_refused",
			as:      user,
			want:    http.StatusConflict,
		},
	})
}

var moderationAuditFailureSteps = []step{
	{
		request: "ban_user_audit_unavailable",
		as:      admin,
		want:    http.StatusServiceUnavailable,
	},
	{
		request: "role_unchanged",
		as:      user,
		want:    http.StatusOK,
	},
	{
		request: "user_admitted",
		as:      user,
		want:    http.StatusOK,
	},
	{
		verify: "audit_empty",
	},
}

func TestModerationAuditFailureJourney(t *testing.T) {
	afterReset := func(t *testing.T) { failInserts(t, "moderation_audit_log") }

	runJourneyWithSetup(t, api, api.handler, "ModerationAuditFailure", afterReset, nil, moderationAuditFailureSteps)
}

func TestModerationBanWriteFailureJourney(t *testing.T) {
	afterReset := func(t *testing.T) { failInserts(t, "permission_relationships") }

	runJourneyWithSetup(t, api, api.handler, "ModerationBanWriteFailure", afterReset, nil, []step{
		{
			request: "ban_user_write_unavailable",
			as:      admin,
			want:    http.StatusServiceUnavailable,
		},
		{
			request: "role_unchanged",
			as:      user,
			want:    http.StatusOK,
		},
		{
			verify: "audit_empty",
		},
	})
}

func TestUserRenameJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "UserRename", nil, []step{
		{
			request: "rename_user",
			as:      admin,
			want:    http.StatusNoContent,
		},
		{
			request: "renamed_user",
			as:      admin,
			want:    http.StatusOK,
		},
		{
			request: "renamed_profile",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "same_name_unchanged",
			as:      admin,
			want:    http.StatusNoContent,
		},
		{
			// Test safety: Reader One's token, issued before the rename, still carries the old name, which must not
			// overwrite the new one.
			request: "stale_session_log",
			as:      user,
			want:    http.StatusOK,
		},
		{
			request: "name_kept",
			as:      admin,
			want:    http.StatusOK,
		},
		{
			request: "renamed_on_leaderboard",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			verify: "rename_audited",
		},
		{
			request: "file_deletion",
			as:      admin,
			want:    http.StatusAccepted,
		},
		{
			job: "run_worker",
		},
		{
			verify: "names_forgotten",
		},
	})
}
