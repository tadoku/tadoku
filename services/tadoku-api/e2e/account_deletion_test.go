package e2e_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
)

const (
	accountDeletionJourneyDir = "testdata/journeys/AdminAccountDeletion"
	refusedFilingDir          = "testdata/AccountDeletion/refused_filing"
	contestEndDayDir          = "testdata/AccountDeletion/contest_end_day"
	readerUserID              = "11111111-1111-4111-8111-111111111111"
	readerLogin               = `{"email":"reader@example.test","password":"` + identityFixturePassword + `"}`
)

func TestAccountDeletionJobRequiresLock(t *testing.T) {
	t.Parallel()
	s := newDeletionScenario(t)
	s.enqueueReaderDeletionJob(t, "account.delete.v2")

	if failed := s.runJobs(t); failed != 1 {
		t.Errorf("worker failed %d jobs, want only the job for a user without a deletion lock", failed)
	}
	s.checkVerifyGolden(t, "testdata/AccountDeletion/unlocked_job")
}

func TestAccountDeletionReplayedJobChangesNothing(t *testing.T) {
	t.Parallel()
	s := newDeletionScenario(t)
	s.fileReaderDeletion(t)
	if failed := s.runJobs(t); failed != 0 {
		t.Fatalf("worker failed %d jobs of the deletion", failed)
	}
	s.checkVerifyGolden(t, "testdata/AccountDeletion/reader_deleted")

	s.enqueueReaderDeletionJob(t, "account.delete.v1")

	if failed := s.runJobs(t); failed != 0 {
		t.Errorf("worker failed %d jobs, want the replayed deletion to complete", failed)
	}
	s.checkVerifyGolden(t, "testdata/AccountDeletion/reader_deletion_replayed")
}

// The notice is written after the tombstone and every removal of the account's data, so its failure has to undo them.
// The retry is made due at once, because its backoff has jitter and the expected result holds the fixture instant.
func TestAccountDeletionRetryAfterFailureRemovesEverything(t *testing.T) {
	serialtest.Require(t, "a schema fault")
	s := newDeletionScenario(t)
	s.fileReaderDeletion(t)
	failInserts(t, "emails")

	stop := s.startWorker(t, deletionRole)
	defer stop()
	s.waitForFailedDeletionAttempt(t)
	stop()
	s.checkVerifyGolden(t, "testdata/AccountDeletion/first_attempt_failed")

	if _, err := api.db.Pool.Exec(t.Context(), `alter table emails disable trigger fail_insert`); err != nil {
		t.Fatal(err)
	}
	due, err := api.db.Pool.Exec(t.Context(), `update jobs
		set next_attempt_at = created_at
		where tenant = $1
		  and task_type = 'account.delete.v2'
		  and state = 'pending'`, s.tenant(t, deletionRole).String())
	if err != nil || due.RowsAffected() != 1 {
		t.Fatalf("make the retry due: rows=%d err=%v", due.RowsAffected(), err)
	}
	if failed := s.runJobs(t); failed != 0 {
		t.Errorf("worker failed %d jobs, want the retried deletion to complete", failed)
	}
	s.checkVerifyGolden(t, "testdata/AccountDeletion/reader_deleted")
}

func TestAccountDeletionSkipsNoticeToAddressThatCannotReceiveMail(t *testing.T) {
	t.Parallel()
	s := newDeletionScenario(t)
	s.fileReaderDeletion(t)
	changed, err := api.db.Pool.Exec(t.Context(),
		`update accounts set email = email || E'\n' where tenant = $1 and user_id = $2`,
		s.tenant(t, deletionRole).String(), readerUserID)
	if err != nil || changed.RowsAffected() != 1 {
		t.Fatalf("store an address with a line break: rows=%d err=%v", changed.RowsAffected(), err)
	}

	if failed := s.runJobs(t); failed != 0 {
		t.Errorf("worker failed %d jobs, want the deletion to complete without a notice", failed)
	}
	s.checkVerifyGolden(t, "testdata/AccountDeletion/unmailable_address")
}

func TestAccountDeletionFreesTheAddress(t *testing.T) {
	tokens := resetAccountDeletion(t)
	fileReaderDeletion(t, tokens)
	if failed := runJobs(t); failed != 0 {
		t.Fatalf("worker failed %d jobs of the deletion", failed)
	}

	response := identityRequest(t, api.handler, "tadoku/prod", "POST", "/identity/registration",
		`{"email":"reader@example.test","display_name":"New Reader","password":"Independent-653!"}`, "", nil)

	requireIdentityStatus(t, response, http.StatusCreated)
	checkVerifyGolden(t, api, "testdata/AccountDeletion/address_registered_again")
}

func TestAccountDeletionKeepsContestsEndedBeforeToday(t *testing.T) {
	resetJourney(t, api, contestEndDayDir)
	tokens, err := loadCast(nil)
	if err != nil {
		t.Fatal(err)
	}

	fileReaderDeletion(t, tokens)
	if failed := runJobs(t); failed != 0 {
		t.Fatalf("worker failed %d jobs of the deletion", failed)
	}

	checkVerifyGolden(t, api, contestEndDayDir)
}

// runJobs runs the journey worker at the fixture instant and returns the number of jobs that failed.
func runJobs(t *testing.T) (failed int) {
	t.Helper()
	atFixtureInstant(t, func() {
		stop := startWorker(t, t.Context(), api, "")
		defer stop()
		failed = waitForWorker(t, api, "")
	})
	return failed
}

func resetAccountDeletion(t *testing.T) map[member]string {
	t.Helper()
	resetJourney(t, api, accountDeletionJourneyDir)
	tokens, err := loadCast(nil)
	if err != nil {
		t.Fatal(err)
	}
	return tokens
}

func readerDeletion(tokens map[member]string) *http.Request {
	request := readerDeletionRequest()
	authorize(request, admin, tokens)
	return request
}

// readerDeletionRequest builds the admin's filing for the reader, confirmed with the address the account cast gives
// it, without credentials.
func readerDeletionRequest() *http.Request {
	request := httptest.NewRequest(http.MethodPost, "/profile/users/"+readerUserID+"/account-deletion",
		strings.NewReader(`{"email":"reader@example.test","reason":"Owner confirmed by email"}`))
	request.Header.Set("Content-Type", "application/json")
	return request
}

func fileReaderDeletion(t *testing.T, tokens map[member]string) {
	t.Helper()
	response := httptest.NewRecorder()
	atFixtureInstant(t, func() { api.handler.ServeHTTP(response, readerDeletion(tokens)) })
	if response.Code != http.StatusAccepted {
		t.Fatalf("filing: status=%d body=%s, want 202", response.Code, response.Body)
	}
}

func requireBody(t *testing.T, response *httptest.ResponseRecorder, status int, fragment string) {
	t.Helper()
	if response.Code != status || !strings.Contains(response.Body.String(), fragment) {
		t.Errorf("status=%d body=%s, want %d with %s", response.Code, response.Body, status, fragment)
	}
}

func TestAccountDeletionErasesContestCorrections(t *testing.T) {
	t.Parallel()
	const journey = "testdata/journeys/AccountDeletion"
	s := newScenario(t, deletionRole)
	s.seed(t, deletionRole, tenantSeed{
		setup:         []string{journey + "/setup.sql"},
		finalize:      []string{"testdata/AccountDeletion/corrections.sql"},
		relationships: []string{"testdata/AccountDeletion/relationships.json"},
	})
	s.fileReaderDeletion(t)
	if failed := s.runJobs(t); failed != 0 {
		t.Fatalf("worker failed %d jobs", failed)
	}
	s.checkVerifyGolden(t, journey+"/07_deleted")
	s.checkVerifyGolden(t, journey+"/09_contest_events")
}

func TestAccountDeletionWorkerListsBothJobVersions(t *testing.T) {
	t.Parallel()
	s := newScenario(t, deletionRole)
	s.seed(t, deletionRole, tenantSeed{})
	tenant := s.tenant(t, deletionRole).String()
	const other = "44444444-4444-4444-8444-444444444444"
	_, err := api.db.Pool.Exec(t.Context(), `update users
		set deletion_locked_at = $1
		where tenant = $2
		  and id in ($3, $4)`, s.clock.Now(), tenant, readerUserID, other)
	if err != nil {
		t.Fatal(err)
	}

	failed := func(version, user string) string {
		t.Helper()
		var id int64
		err := api.db.Pool.QueryRow(t.Context(), `insert into jobs
			(tenant, task_type, payload, state, attempts, failed_at, last_error)
			values ($1, $2, jsonb_build_object('user_id', $3::text), 'failed', 5, $4, 'handler_error')
			returning id`, tenant, version, user, s.clock.Now()).Scan(&id)
		if err != nil {
			t.Fatal(err)
		}
		return fmt.Sprint(id)
	}
	v1 := failed("account.delete.v1", other)
	v2 := failed("account.delete.v2", readerUserID)

	run := func(args ...string) string {
		t.Helper()
		out, err := workerCommand(t, args...).CombinedOutput()
		if err != nil {
			t.Fatalf("worker %v: %v\n%s", args, err, out)
		}
		return string(out)
	}
	run("replay", "--tenant", tenant, "--id", v2, "--actor", "operator", "--reason", "repaired")
	all := run("deletions", "--tenant", tenant)
	one := run("deletions", "--tenant", tenant, "--account", readerUserID)

	hasJob := func(out, user, id, details string) bool {
		for line := range strings.Lines(out) {
			row := strings.Fields(line)
			if len(row) == 8 && row[0] == user && (id == "" || row[3] == id) && strings.Join(row[4:], " ") == details {
				return true
			}
		}
		return false
	}

	const failure = "failed 5 handler_error -"
	if !hasJob(all, other, v1, failure) || strings.Contains(one, other) {
		t.Errorf("expected v1 job %s only in the tenant listing", v1)
	}
	for _, listing := range []string{all, one} {
		t.Log(listing)
		if !hasJob(listing, readerUserID, v2, failure) || !hasJob(listing, readerUserID, "", "pending 0 - "+v2) {
			t.Errorf("missing failed v2 job %s or its replay", v2)
		}
	}
}
