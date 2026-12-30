package e2e_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCorrectedContestLogCopies(t *testing.T) {
	t.Parallel()
	t.Run("running_copy_drift", func(t *testing.T) {
		t.Parallel()
		s := newCopyScenario(t)
		tenant := s.tenant(t, primaryRole).String()
		tag, err := api.db.Pool.Exec(t.Context(), `update contest_logs
			set tags = '{stale}',
			  log_deleted_at = corrected_at
			where tenant = $1
			  and contest_id = $2
			  and log_id <> $3`, tenant, copiesRunningContest, copiesUser2Log)
		if err != nil || tag.RowsAffected() != 2 {
			t.Fatalf("introduce stale tags and a false deletion: %v, %v", tag, err)
		}
		got := contestLogDrift(t, s)
		if !strings.Contains(got, `"drifted":["running contest tags"]`) ||
			!strings.Contains(got, `"drifted":["owner, language, activity or deletion"]`) {
			t.Errorf("want stale tags only on the uncorrected copy and a deletion mismatch on the correction: %s", got)
		}
	})

	for _, name := range []string{"registered", "without_registration"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newCopyScenario(t)
			if name == "without_registration" {
				tag, err := api.db.Pool.Exec(t.Context(), `delete from contest_registrations
					where tenant = $1
					  and id = 'e0000000-0000-4000-8000-0000000000d1'`, s.tenant(t, primaryRole).String())
				if err != nil || tag.RowsAffected() != 1 {
					t.Fatalf("remove registration: %v, %v", tag, err)
				}
			}

			const corrected = `select to_jsonb(contest_logs) as row from contest_logs where corrected_at is not null`
			before := s.verifyRows(t, primaryRole, corrected)
			if before == "[]" {
				t.Fatal("missing corrected copy")
			}
			req := httptest.NewRequest(http.MethodPut, "/immersion/logs/d0000000-0000-4000-8000-0000000000d2",
				strings.NewReader(`{"duration_seconds":900,"description":"Profile edit","tags":["podcast"]}`))
			req.Header.Set("Content-Type", "application/json")
			if res := s.serve(t, primaryRole, user, req); res.Code != http.StatusOK {
				t.Fatalf("edit profile: %d %s", res.Code, res.Body)
			}
			const profile = `select duration_seconds, description, tags
				from logs
				where id = 'd0000000-0000-4000-8000-0000000000d2'`
			const want = `[{"duration_seconds":900,"description":"Profile edit","tags":["podcast"]}]`
			if got := s.verifyRows(t, primaryRole, profile); got != want {
				t.Errorf("edited profile: got %s, want %s", got, want)
			}
			if got := s.verifyRows(t, primaryRole, corrected); got != before {
				t.Errorf("profile edit changed corrected copy: got %s, want %s", got, before)
			}
			if rows := contestLogDrift(t, s); rows != "[]" {
				t.Errorf("drift after profile edit: %s", rows)
			}
			if got := s.verifyRows(t, primaryRole, "select event from contest_events"); got != "[]" {
				t.Errorf("events for unchanged copy: %s", got)
			}
		})
	}
}
