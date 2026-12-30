package e2e_test

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

func TestTenantIsolationJourney(t *testing.T) {
	const key = "e2e/alpha-0000000a"
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		_, err := api.db.Pool.Exec(ctx, "delete from tenants where key = $1 and kind = 'test'", key)
		if err != nil {
			t.Error(err)
		}
	})

	runJourneyWithSetup(t, api, api.handler, "TenantIsolation", func(t *testing.T) {
		parsed, err := tenant.Parse(key)
		if err != nil {
			t.Fatal(err)
		}
		if err := api.flipt.SeedTenant(parsed); err != nil {
			t.Fatal(err)
		}
	}, nil, []step{
		{
			request: "test_guest_admitted",
			as:      alphaGuest,
			want:    http.StatusOK,
			others:  cast{alphaBanned: http.StatusForbidden},
		},
		{request: "test_member_admitted", as: alphaUser, want: http.StatusOK},
		{
			request: "test_tenant_admin",
			as:      alphaAdmin,
			want:    http.StatusOK,
			others:  cast{alphaBanned: http.StatusOK},
		},
		{request: "test_explicit_tester", as: alphaTester, want: http.StatusOK},
		{request: "create_test_log", as: alphaTester, want: http.StatusOK},
		{request: "create_production_log", as: user, want: http.StatusOK},
		{request: "production_leaderboard", as: user, want: http.StatusOK},
		{request: "test_leaderboard", as: alphaTester, want: http.StatusOK},
		{valkey: "separate_cache_keys"},
		{job: "run_worker"},
		{verify: "production_complete_test_paused"},
		{valkey: "base_keeps_test_cache"},
		{job: "run_branch_worker", forTenant: key},
		{verify: "both_tenants_complete"},
		{request: "ban_test_tester", as: alphaAdmin, want: http.StatusOK},
		{request: "test_ban_enforced", as: alphaTester, want: http.StatusForbidden},
		{request: "production_tester_unaffected", as: user2, want: http.StatusOK},
		{request: "production_user_logs", as: user, want: http.StatusOK},
		{request: "production_admin_contest_logs", as: admin, want: http.StatusOK},
		{verify: "separate_log_rows"},
	})
}

func TestLanguageLifecycleJourney(t *testing.T) {
	resetAfter(t)

	runJourney(t, api, "LanguageCreateList", []step{
		{
			request: "list_languages",
			as:      admin,
			want:    http.StatusOK,
		},
		{
			request: "create_language",
			as:      admin,
			want:    http.StatusOK,
			others: cast{
				none:   http.StatusBadRequest,
				guest:  http.StatusUnauthorized,
				user:   http.StatusForbidden,
				banned: http.StatusForbidden,
			},
		},
		{
			request: "list_languages",
			as:      admin,
			want:    http.StatusOK,
		},
		{
			request: "rename_language",
			as:      admin,
			want:    http.StatusOK,
			others: cast{
				none:   http.StatusBadRequest,
				guest:  http.StatusUnauthorized,
				user:   http.StatusForbidden,
				banned: http.StatusForbidden,
			},
		},
		{
			request: "list_renamed",
			as:      admin,
			want:    http.StatusOK,
		},
		{
			request: "repeat_update",
			as:      admin,
			want:    http.StatusOK,
		},
		{
			request: "duplicate_create",
			as:      admin,
			want:    http.StatusConflict,
		},
		{
			request: "rejected_update",
			as:      user,
			want:    http.StatusForbidden,
			others: cast{
				guest:  http.StatusUnauthorized,
				banned: http.StatusForbidden,
			},
		},
		{
			request: "list_unchanged",
			as:      admin,
			want:    http.StatusOK,
		},
	})
}

func TestContestCreationJourney(t *testing.T) {
	ids := append(bytes.Repeat([]byte{0x11}, 16), bytes.Repeat([]byte{0x22}, 16)...)

	runScenarioJourney(t, api.handler, "ContestCreation", bytes.NewReader(ids), []step{
		{
			request: "reject_invalid_contest",
			as:      user,
			want:    http.StatusBadRequest,
			others: cast{
				none:   http.StatusBadRequest,
				guest:  http.StatusUnauthorized,
				banned: http.StatusForbidden,
			},
		},
		{verify: "rejection_keeps_user_upsert"},
		{
			request: "create_public_contest",
			as:      user,
			want:    http.StatusOK,
			others: cast{
				none:   http.StatusBadRequest,
				guest:  http.StatusUnauthorized,
				banned: http.StatusForbidden,
			},
		},
		{
			request: "other_user_finds_contest",
			as:      user2,
			want:    http.StatusOK,
		},
		{
			request: "other_user_lists_contest",
			as:      user2,
			want:    http.StatusOK,
		},
		{
			request: "admin_creates_official_contest",
			as:      admin,
			want:    http.StatusOK,
			others: cast{
				none:   http.StatusBadRequest,
				guest:  http.StatusUnauthorized,
				user:   http.StatusForbidden,
				banned: http.StatusForbidden,
			},
		},
		{
			request: "official_contest_is_latest",
			as:      user2,
			want:    http.StatusOK,
		},
	})
}

func TestScoringRuleSetDraftJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "ScoringRuleSetDraft", nil, []step{
		{request: "create_platform_draft", as: admin, want: http.StatusOK, others: cast{user: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "platform_draft_visible_to_admin", as: admin, want: http.StatusOK},
		{request: "platform_draft_hidden_from_member", as: user, want: http.StatusOK},
		{request: "create_contest_draft", as: user, want: http.StatusOK, others: cast{user2: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "contest_draft_visible_to_owner", as: user, want: http.StatusOK, others: cast{user2: http.StatusForbidden}},
	})
}

func TestScoringRuleSetDraftAtomicFailureJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "ScoringRuleSetDraftAtomicFailure", nil, []step{
		{request: "create_two_rule_draft_with_collision", as: admin, want: http.StatusInternalServerError},
		{request: "failed_draft_left_no_version", as: admin, want: http.StatusOK},
	})
}

func TestPlatformScoringRuleSetLifecycleJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "PlatformScoringRuleSetLifecycle", nil, []step{
		{request: "create_draft", as: admin, want: http.StatusOK, others: cast{user: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "publish_draft", as: admin, want: http.StatusOK, others: cast{user: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "published_not_active", as: admin, want: http.StatusOK},
		{request: "activate_published", as: admin, want: http.StatusNoContent, others: cast{user: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "active_scores_preview", as: user, want: http.StatusOK},
	})
}

func TestContestScoringRuleSetLifecycleJourney(t *testing.T) {
	start := fixtureInstant.Add(12 * time.Hour)
	runScenarioJourney(t, api.handler, "ContestScoringRuleSetLifecycle", nil, []step{
		{request: "create_override_draft", as: user, want: http.StatusOK, others: cast{user2: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "publish_draft", as: user, want: http.StatusOK, others: cast{user2: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "activate_published", as: user, want: http.StatusNoContent, others: cast{user2: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "active_rule_set_visible", as: user, want: http.StatusOK},
		{request: "change_rejected_at_start", as: user, want: http.StatusConflict, others: cast{admin: http.StatusConflict, user2: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}, at: start},
		{request: "activate_new_platform", as: admin, want: http.StatusNoContent, at: start},
		{request: "pinned_fallback_preview", as: user, want: http.StatusOK, at: start},
	})
}

func TestContestModerationDetachLogJourney(t *testing.T) {
	mutationTime := time.Date(2027, 1, 2, 12, 0, 0, 0, time.UTC)
	runScenarioJourneyWithSetup(t, api.handler, "ContestModerationDetachLog", func(t *testing.T, s *fixtureScenario) {
		key := s.tenant(t, primaryRole).Key()
		if err := flipt.Grant(key, featureflags.ContestModeration, "22222222-2222-4222-8222-222222222222"); err != nil {
			t.Fatal(err)
		}
	}, nil, []step{
		{request: "detach", as: user2, want: http.StatusOK, others: cast{user: http.StatusForbidden, guest: http.StatusUnauthorized, banned: http.StatusForbidden}, at: mutationTime},
		{request: "owner_reads_detached", as: user, want: http.StatusOK, at: mutationTime},
		{request: "repeat_absent_detach", as: user2, want: http.StatusOK, at: mutationTime},
		{request: "owner_reads_still_detached", as: user, want: http.StatusOK, at: mutationTime},
		{verify: "audit_and_jobs"},
		{request: "preview_detached", as: admin, want: http.StatusNotFound, at: mutationTime},
	})
}

func TestContestRegistrationJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "ContestRegistration", nil, []step{
		{
			request: "create_ongoing_contest",
			as:      user,
			want:    http.StatusOK,
		},
		{
			request: "registration_initially_missing",
			as:      user,
			want:    http.StatusNoContent,
		},
		{
			request: "register",
			as:      user,
			want:    http.StatusOK,
			others:  cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden},
		},
		{
			request: "registration_visible",
			as:      user,
			want:    http.StatusOK,
		},
		{
			request: "second_user_registers",
			as:      user2,
			want:    http.StatusOK,
		},
		{
			request: "second_user_sees_own_registration",
			as:      user2,
			want:    http.StatusOK,
		},
		{
			request: "ongoing_registration",
			as:      user,
			want:    http.StatusOK,
		},
		{
			request: "update_languages",
			as:      user,
			want:    http.StatusOK,
		},
		{
			request: "updated_registration_visible",
			as:      user,
			want:    http.StatusOK,
		},
		{
			request: "registration_no_longer_ongoing",
			as:      user,
			want:    http.StatusOK,
			at:      fixtureInstant.Add(24 * time.Hour),
		},
		{
			request: "registrants_appear_on_leaderboard",
			as:      user2,
			want:    http.StatusOK,
			at:      fixtureInstant.Add(24 * time.Hour),
		},
	})
}

func TestYearlyContestRegistrationJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "YearlyContestRegistration", nil, []step{
		{request: "create_private_contest", as: user, want: http.StatusOK, others: cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "register_private_contest", as: user, want: http.StatusOK, others: cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "owner_reads_private_history", as: user, want: http.StatusOK},
		{request: "other_user_sees_empty_history", as: user2, want: http.StatusOK},
		{request: "create_public_contest", as: user, want: http.StatusOK, others: cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "register_public_contest", as: user, want: http.StatusOK, others: cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden}, at: fixtureInstant.Add(time.Second)},
		{request: "owner_reads_mixed_history", as: user, want: http.StatusOK},
		{request: "other_user_reads_public_history", as: user2, want: http.StatusOK},
		{request: "history_remains_after_contests_end", as: user, want: http.StatusOK, at: fixtureInstant.Add(24 * time.Hour)},
	})
}

func grantRegistrationModeration(t *testing.T, s *fixtureScenario) {
	t.Helper()
	key := s.tenant(t, primaryRole).Key()
	adminID := "22222222-2222-4222-8222-222222222222"
	if err := flipt.Grant(key, featureflags.ContestModeration, readerUserID, adminID); err != nil {
		t.Fatal(err)
	}
}

func TestContestRegistrationDetachJourney(t *testing.T) {
	runScenarioJourneyWithSetup(t, api.handler, "ContestRegistrationDetach", grantRegistrationModeration, nil, []step{
		{
			request: "existing_registration",
			as:      user,
			want:    http.StatusOK,
		},
		{
			request: "summary_before_detach",
			as:      guest,
			want:    http.StatusOK,
		},
		{
			request: "remove_language",
			as:      user,
			want:    http.StatusOK,
			others:  cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden},
		},
		{
			request: "registration_updated",
			as:      user,
			want:    http.StatusOK,
		},
		{
			request: "summary_after_detach",
			as:      guest,
			want:    http.StatusOK,
		},
		{verify: "logs_detached"},
		{verify: "eligibility"},
		{request: "add_language", as: user, want: http.StatusOK},
		{request: "language_added", as: user, want: http.StatusOK},
		{request: "admin_preview", as: admin, want: http.StatusOK},
		{request: "admin_update", as: admin, want: http.StatusNoContent},
		{verify: "updated_registration"},
	})
}

func TestModerationRegistrationUpdate(t *testing.T) {
	const journey = "testdata/journeys/ContestRegistrationDetach"
	const stepDir = journey + "/11_admin_update"
	const cases = "testdata/ModerationRegistrationUpdate"
	setup := func(t *testing.T) *fixtureScenario {
		t.Helper()
		s := newFixtureScenario(t)
		s.seed(t, primaryRole, tenantSeed{
			setup:         []string{journey + "/setup.sql"},
			relationships: []string{"testdata/ModerationContestList/relationships.json"},
		})
		return s
	}

	const contest = "f2222222-2222-4222-8222-222222222222"
	const other = "f3333333-3333-4333-8333-333333333333"
	const logID = "d4444444-4444-4444-8444-444444444444"
	type snapshot struct{ registration, profile, events, effects string }
	state := func(t *testing.T, s *fixtureScenario) snapshot {
		t.Helper()
		get := func(path string) string {
			t.Helper()
			req := httptest.NewRequest(http.MethodGet, "/immersion/"+path, nil)
			got := s.serve(t, primaryRole, user, req)
			if got.Code == http.StatusNoContent && strings.HasSuffix(path, "/registration") {
				return ""
			}
			if got.Code != http.StatusOK {
				t.Fatalf("%s returned %d", path, got.Code)
			}
			return got.Body.String()
		}
		return snapshot{
			registration: get("contests/" + contest + "/registration"),
			profile:      get("logs/" + logID),
			events:       get("contests/" + contest + "/events"),
			effects:      s.verifyRows(t, primaryRole, readVerifyQuery(t, journey+"/12_updated_registration")),
		}
	}
	save := func(t *testing.T, s *fixtureScenario, want int) {
		t.Helper()
		req := readHTTPRequest(t, stepDir)
		defer req.Body.Close()
		requireBody(t, s.serve(t, primaryRole, admin, req), want, "")
	}

	t.Run("access and retry", func(t *testing.T) {
		s := setup(t)
		before := state(t, s)
		save(t, s, http.StatusNotFound)
		grantRegistrationModeration(t, s)
		impl := implementation{name: "tadoku-api", handler: api.handler}
		s.checkCase(t, cases+"/401_guest", http.StatusUnauthorized, impl)
		s.checkCase(t, cases+"/403_non_admin", http.StatusForbidden, impl)
		if before != state(t, s) {
			t.Fatal("denied request changed contest state")
		}

		save(t, s, http.StatusNoContent)
		after := state(t, s)
		if strings.Count(after.events, "log.withdrawn") != 1 || !strings.Contains(after.events, logID) {
			t.Fatalf("unexpected withdrawals: %s", after.events)
		}
		if strings.Contains(after.profile, contest) || !strings.Contains(after.profile, other) {
			t.Fatal("expected only the selected contest to lose its copy")
		}
		save(t, s, http.StatusConflict)
		if after != state(t, s) {
			t.Fatal("retry changed contest state")
		}
	})

	t.Run("finished contest", func(t *testing.T) {
		s := setup(t)
		grantRegistrationModeration(t, s)
		s.clock.Set(time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC))
		before := state(t, s)
		save(t, s, http.StatusForbidden)
		if before != state(t, s) {
			t.Fatal("changed a finished contest")
		}
	})

	t.Run("missing registration", func(t *testing.T) {
		s := setup(t)
		grantRegistrationModeration(t, s)
		key := s.tenant(t, primaryRole)
		const id = "e2222222-2222-4222-8222-222222222222"
		writeTenantRows(t, key.String(), "delete from contest_registrations where id = $1", id)
		before := state(t, s)
		save(t, s, http.StatusNotFound)
		if before != state(t, s) {
			t.Fatal("recreated a missing registration")
		}
	})

	t.Run("audit failure rolls everything back", func(t *testing.T) {
		s := setup(t)
		grantRegistrationModeration(t, s)
		before := state(t, s)
		failInserts(t, "moderation_audit_log")
		save(t, s, http.StatusServiceUnavailable)
		if before != state(t, s) {
			t.Fatal("registration, logs or events survived the failed audit insert")
		}
	})

	t.Run("recheck after the participant lock", func(t *testing.T) {
		s := setup(t)
		grantRegistrationModeration(t, s)
		before := state(t, s)
		req := readHTTPRequest(t, stepDir)
		defer req.Body.Close()
		key := s.tenant(t, primaryRole)
		token, err := signCastToken(key.Key(), admin)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+token)
		served := make(chan *httptest.ResponseRecorder, 1)
		err = api.db.SeedTenant(t.Context(), key, func(ctx context.Context, tx pgx.Tx) error {
			if _, err := tx.Exec(ctx, "select 1 from users where id = $1 for update", readerUserID); err != nil {
				return err
			}
			go func() { served <- s.serveRequest(api.handler, req) }()
			waitForLockWaiters(t, 1, served)
			_, err := tx.Exec(ctx, `update contest_logs
				set duration_seconds = 120
				where contest_id = 'f2222222-2222-4222-8222-222222222222'`)
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		requireBody(t, <-served, http.StatusConflict, "")
		if before != state(t, s) {
			t.Fatal("stale preview changed registration, eligibility, audit or events")
		}
	})
}

func TestContestRegistrationFrozenAfterEndJourney(t *testing.T) {
	dayAfterEnd := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)

	runScenarioJourney(t, api.handler, "ContestRegistrationFrozenAfterEnd", nil, []step{
		{request: "remove_language_after_end", as: user, want: http.StatusForbidden, at: dayAfterEnd},
		{request: "registration_unchanged", as: user, want: http.StatusOK, at: dayAfterEnd},
		{verify: "logs_and_registration_kept"},
	})
}

func TestYearlyScoresLanguageNameChangeJourney(t *testing.T) {
	resetAfter(t)

	runJourney(t, api, "YearlyScoresLanguageNameChange", []step{
		{request: "scores_before", as: user, want: http.StatusOK},
		{request: "update_language_name", as: admin, want: http.StatusOK, others: cast{guest: http.StatusUnauthorized, user: http.StatusForbidden, banned: http.StatusForbidden}},
		{request: "scores_after", as: user2, want: http.StatusOK},
	})
}

func TestContestParticipantDetachJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "ContestParticipantDetach", nil, []step{
		{request: "scores_before", as: user2, want: http.StatusOK},
		{request: "activity_before", as: guest, want: http.StatusOK},
		{request: "remove_language", as: user, want: http.StatusOK, others: cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "scores_after", as: user2, want: http.StatusOK},
		{request: "activity_after", as: guest, want: http.StatusOK},
	})
}

func TestLogRegistrationDetachJourney(t *testing.T) {
	runScenarioJourney(t, api.handler, "LogRegistrationDetach", nil, []step{
		{request: "log_before", as: user, want: http.StatusOK},
		{request: "contest_logs_before", as: user2, want: http.StatusOK},
		{request: "remove_language", as: user, want: http.StatusOK, others: cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden}},
		{request: "log_after", as: user, want: http.StatusOK},
		{request: "contest_logs_after", as: user2, want: http.StatusOK},
		{request: "profile_logs_unchanged", as: user, want: http.StatusOK},
	})
}
