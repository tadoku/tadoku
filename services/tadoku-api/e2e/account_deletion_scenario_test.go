package e2e_test

import (
	"net/http"
	"testing"
	"time"
)

const deletionRole = "deletion"

// newDeletionScenario provisions one deletion tenant holding the account cast, with Admin One as administrator.
func newDeletionScenario(t *testing.T) *scenario {
	t.Helper()
	s := newScenario(t, deletionRole)
	s.seed(t, deletionRole, tenantSeed{
		finalize:      []string{"testdata/AccountDeletion/reader_activity.sql"},
		relationships: []string{"testdata/AccountDeletion/relationships.json"},
	})
	return s
}

func (s *scenario) fileReaderDeletion(t *testing.T) {
	t.Helper()
	response := s.serve(t, deletionRole, admin, readerDeletionRequest())
	if response.Code != http.StatusAccepted {
		t.Fatalf("filing: status=%d body=%s, want 202", response.Code, response.Body)
	}
}

// enqueueReaderDeletionJob inserts account.delete.v1 for the reader as fixture SQL, so it reaches the worker without a
// filing.
func (s *scenario) enqueueReaderDeletionJob(t *testing.T) {
	t.Helper()
	_, err := api.db.Pool.Exec(t.Context(), `insert into jobs (tenant, task_type, payload, created_at, next_attempt_at)
		values ($1, 'account.delete.v1', $2, $3, $3)`,
		s.tenant(t, deletionRole).String(),
		`{"user_id":"`+readerUserID+`"}`,
		s.clock.Now(),
	)
	if err != nil {
		t.Fatal(err)
	}
}

func (s *scenario) runJobs(t *testing.T) (failed int) {
	t.Helper()
	stop := s.startWorker(t, deletionRole)
	defer stop()
	return waitForWorker(t, api, s.tenant(t, deletionRole).String())
}

// waitForFailedDeletionAttempt waits until the reader's deletion job has failed one attempt and awaits its retry.
func (s *scenario) waitForFailedDeletionAttempt(t *testing.T) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		var state string
		var attempts int
		err := api.db.Pool.QueryRow(t.Context(), `select state, attempts
			from jobs
			where tenant = $1
			  and task_type = 'account.delete.v1'`,
			s.tenant(t, deletionRole).String(),
		).Scan(&state, &attempts)
		if err != nil {
			t.Fatal(err)
		}
		if state == "pending" && attempts == 1 {
			return
		}
		if (state != "pending" && state != "running") || attempts > 1 || time.Now().After(deadline) {
			t.Fatalf("deletion job is %s after %d attempts, want one failed attempt", state, attempts)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

// checkVerifyGolden runs directory's verify.sql bound to the deletion tenant, so row-level security confines every
// table it reads.
func (s *scenario) checkVerifyGolden(t *testing.T, directory string) {
	t.Helper()
	checkJSONGolden(t, directory, []byte(s.verifyRows(t, deletionRole, readVerifyQuery(t, directory))))
}
