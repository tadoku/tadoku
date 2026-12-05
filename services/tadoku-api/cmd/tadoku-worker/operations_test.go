package main

import (
	"bytes"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

const (
	otherTenant = "e2e/ops-0123abcd"
	official    = "leaderboard.invalidate_official.v1"
)

func idPayload(field string) string { return `{"` + field + `":"` + uuid.NewString() + `"}` }

func userPayload(id uuid.UUID) string { return `{"user_id":"` + id.String() + `"}` }

func operate(t *testing.T, args ...string) (string, error) {
	t.Helper()
	var out bytes.Buffer
	err := command(t.Context(), args, &out, slog.New(slog.NewTextHandler(io.Discard, nil)))
	return out.String(), err
}

func operationsDatabase(t *testing.T) *testpostgres.Database {
	t.Helper()
	db := workerTestDatabase(t)
	_, err := db.Pool.Exec(t.Context(), `insert into tenants (key, kind) values ($1, 'test')`, otherTenant)
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func insertJob(
	t *testing.T,
	db *testpostgres.Database,
	tenantKey, taskType, state, payload string,
	replayOf int64,
) int64 {
	t.Helper()
	var failedAt, completedAt, lastError, source, actor, reason, claim, lease any
	switch state {
	case "failed":
		failedAt, lastError = time.Now(), "handler_error"
	case "completed":
		completedAt = time.Now()
	case "running":
		claim, lease = uuid.New(), time.Now().Add(time.Minute)
	}
	if replayOf != 0 {
		source, actor, reason = replayOf, "operator", "repaired"
	}
	var id int64
	err := db.Pool.QueryRow(
		t.Context(),
		`insert into jobs (
			tenant, task_type, payload, state, attempts, failed_at, completed_at, last_error,
			replay_of_id, replay_actor, replay_reason, claim_token, lease_expires_at
		)
		values ($1, $2, $3, $4, 1, $5, $6, $7, $8, $9, $10, $11, $12)
		returning id`,
		tenantKey, taskType, payload, state, failedAt, completedAt, lastError, source, actor, reason, claim, lease,
	).Scan(&id)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func useOwnerRole(t *testing.T, db *testpostgres.Database) {
	t.Helper()
	owner := db.Pool.Config().ConnConfig
	t.Setenv("WORKER_POSTGRES_USER", owner.User)
	t.Setenv("WORKER_POSTGRES_PASSWORD", owner.Password)
}

// line reports whether out has a line whose whitespace-separated fields start with want.
func line(out string, want ...string) bool {
	for _, l := range strings.Split(out, "\n") {
		fields := strings.Fields(l)
		if len(fields) >= len(want) && slices.Equal(fields[:len(want)], want) {
			return true
		}
	}
	return false
}

func id(n int64) string { return fmt.Sprint(n) }

func TestEveryOperationRefusesTheOwnerRole(t *testing.T) {
	db := operationsDatabase(t)
	failed := insertJob(t, db, "tadoku/prod", official, "failed", `{"year":2025}`, 0)
	useOwnerRole(t, db)
	t.Setenv("WORKER_BRANCH", "")

	for _, args := range [][]string{
		{"inspect", "--tenant", "tadoku/prod"},
		{"inspect", "--all-tenants"},
		{"deletions", "--tenant", "tadoku/prod"},
		{"retire-check", "--type", "leaderboard.invalidate_official.v1"},
		{"replay", "--tenant", "tadoku/prod", "--id", id(failed), "--actor", "operator", "--reason", "repaired"},
		{"unsupported"},
	} {
		_, err := operate(t, args...)
		if err == nil || !strings.Contains(err.Error(), "row-level security") {
			t.Errorf("%v as the owner role: error = %v, want a row-level security refusal", args, err)
		}
	}
	var jobs int
	if err := db.Pool.QueryRow(t.Context(), `select count(*) from jobs`).Scan(&jobs); err != nil {
		t.Fatal(err)
	}
	if jobs != 1 {
		t.Errorf("jobs after refused operations = %d, want 1", jobs)
	}
}

func TestInspectShowsOnlyTheSelectedTenant(t *testing.T) {
	db := operationsDatabase(t)
	prodFailed := insertJob(t, db, "tadoku/prod", "email.send.v1", "failed", idPayload("email_id"), 0)
	insertJob(t, db, "tadoku/prod", "email.send.v1", "completed", idPayload("email_id"), 0)
	otherFailed := insertJob(t, db, otherTenant, "email.send.v1", "failed", idPayload("email_id"), 0)

	out, err := operate(t, "inspect", "--tenant", "tadoku/prod", "--type", "email.send.v1")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range [][]string{
		{"tadoku/prod", "email.send.v1", "completed", "1"},
		{"tadoku/prod", "email.send.v1", "failed", "1"},
		{id(prodFailed), "tadoku/prod", "email.send.v1", "failed"},
	} {
		if !line(out, want...) {
			t.Errorf("inspect --tenant output lacks %v:\n%s", want, out)
		}
	}
	if strings.Contains(out, otherTenant) || line(out, id(otherFailed)) {
		t.Errorf("inspect --tenant tadoku/prod shows another tenant:\n%s", out)
	}
}

func TestInspectAllTenantsCountsEveryTenantAndVersion(t *testing.T) {
	db := operationsDatabase(t)
	insertJob(t, db, "tadoku/prod", "leaderboard.invalidate_contest.v1", "failed", idPayload("contest_id"), 0)
	insertJob(t, db, otherTenant, "leaderboard.invalidate_contest.v1", "pending", idPayload("contest_id"), 0)
	insertJob(t, db, otherTenant, "leaderboard.invalidate_official.v1", "pending", `{"year":2025}`, 0)

	out, err := operate(t, "inspect", "--all-tenants", "--type", "leaderboard.invalidate_contest.")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range [][]string{
		{"tadoku/prod", "leaderboard.invalidate_contest.v1", "failed", "1"},
		{otherTenant, "leaderboard.invalidate_contest.v1", "pending", "1"},
	} {
		if !line(out, want...) {
			t.Errorf("inspect --all-tenants output lacks %v:\n%s", want, out)
		}
	}
	if strings.Contains(out, "invalidate_official") {
		t.Errorf("inspect --type with a prefix shows another type:\n%s", out)
	}
}

func TestInspectRequiresExactlyOneScope(t *testing.T) {
	workerTestDatabase(t)
	for _, args := range [][]string{
		{"inspect"},
		{"inspect", "--tenant", "tadoku/prod", "--all-tenants"},
		{"retire-check"},
		{"deletions"},
	} {
		if _, err := operate(t, args...); err == nil || !strings.Contains(err.Error(), "usage:") {
			t.Errorf("%v: error = %v, want usage", args, err)
		}
	}
}

func TestReplayWaitReportsTheReplayedJobsOutcome(t *testing.T) {
	for _, tc := range []struct {
		name  string
		final string
		wait  string
		delay time.Duration
		want  string
	}{
		{"completed", "completed", "3s", 0, ""},
		{"failed", "failed", "3s", 0, "failed with handler_error"},
		{"never finished", "pending", "3s", 0, "still pending"},
		{"completed after the deadline", "completed", "100ms", 400 * time.Millisecond, "still pending"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := workerTestDatabase(t)
			failed := insertJob(t, db, "tadoku/prod", official, "failed", `{"year":2025}`, 0)
			done := make(chan error, 1)
			go func() {
				_, err := operate(t, "replay", "--tenant", "tadoku/prod", "--id", id(failed),
					"--actor", "operator", "--reason", "repaired", "--wait", tc.wait)
				done <- err
			}()
			if tc.final != "pending" {
				finishReplay(t, db, failed, tc.final, tc.delay)
			}
			err := <-done
			if tc.want == "" && err != nil {
				t.Fatalf("replay --wait for a completed job: %v", err)
			}
			if tc.want != "" && (err == nil || !strings.Contains(err.Error(), tc.want)) {
				t.Fatalf("replay --wait error = %v, want %q", err, tc.want)
			}
		})
	}
}

// finishReplay sets the state of failed's replay delay after the replay is inserted.
func finishReplay(t *testing.T, db *testpostgres.Database, failed int64, state string, delay time.Duration) {
	t.Helper()
	var completedAt, failedAt, lastError any
	if state == "completed" {
		completedAt = time.Now()
	} else {
		failedAt, lastError = time.Now(), "handler_error"
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		var replays int
		err := db.Pool.QueryRow(t.Context(), `select count(*) from jobs where replay_of_id = $1`, failed).Scan(&replays)
		if err != nil {
			t.Fatal(err)
		}
		if replays == 0 {
			time.Sleep(20 * time.Millisecond)
			continue
		}
		time.Sleep(delay)
		tag, err := db.Pool.Exec(
			t.Context(),
			`update jobs
			set state = $2, completed_at = $3, failed_at = $4, last_error = $5
			where replay_of_id = $1`,
			failed,
			state,
			completedAt,
			failedAt,
			lastError,
		)
		if err != nil {
			t.Fatal(err)
		}
		if tag.RowsAffected() == 1 {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("replay did not insert a job")
}

func insertUser(t *testing.T, db *testpostgres.Database, tenantKey string, locked, deleted bool) uuid.UUID {
	t.Helper()
	userID := uuid.New()
	var lockedAt, deletedAt any
	if locked {
		lockedAt = time.Now()
	}
	if deleted {
		deletedAt = time.Now()
	}
	_, err := db.Pool.Exec(
		t.Context(),
		`insert into users (tenant, id, display_name, deletion_locked_at, deleted_at)
		values ($1, $2, 'reader', $3, $4)`,
		tenantKey, userID, lockedAt, deletedAt,
	)
	if err != nil {
		t.Fatal(err)
	}
	return userID
}

func TestDeletionsListsPendingDeletionsWithTheirJobs(t *testing.T) {
	db := operationsDatabase(t)
	pending := insertUser(t, db, "tadoku/prod", true, false)
	pendingJob := insertJob(t, db, "tadoku/prod", "account.delete.v1", "failed", userPayload(pending), 0)
	done := insertUser(t, db, "tadoku/prod", true, true)
	insertJob(t, db, "tadoku/prod", "account.delete.v1", "completed", userPayload(done), 0)
	active := insertUser(t, db, "tadoku/prod", false, false)
	other := insertUser(t, db, otherTenant, true, false)
	_, err := db.Pool.Exec(
		t.Context(),
		`insert into moderation_audit_log (tenant, user_id, target_user_id, action, metadata, description)
		values
			('tadoku/prod', $1, $2::uuid, 'request_account_deletion',
				jsonb_build_object('target_user_id', $2::uuid::text), 'filed'),
			('tadoku/prod', $1, $2::uuid, 'ban_user',
				jsonb_build_object('target_user_id', $2::uuid::text), 'spam')`,
		uuid.New(), done,
	)
	if err != nil {
		t.Fatal(err)
	}

	out, err := operate(t, "deletions", "--tenant", "tadoku/prod")
	if err != nil {
		t.Fatal(err)
	}
	if !line(out, pending.String()) || !strings.Contains(out, id(pendingJob)) {
		t.Errorf("deletions output lacks the pending deletion %s with job %d:\n%s", pending, pendingJob, out)
	}
	for _, hidden := range []uuid.UUID{done, active, other} {
		if strings.Contains(out, hidden.String()) {
			t.Errorf("deletions output shows %s, which is not pending in tadoku/prod:\n%s", hidden, out)
		}
	}

	out, err = operate(t, "deletions", "--tenant", "tadoku/prod", "--account", done.String())
	if err != nil {
		t.Fatal(err)
	}
	if !line(out, done.String()) || !strings.Contains(out, "request_account_deletion") {
		t.Errorf("deletions --account output lacks the completed deletion and its audit event:\n%s", out)
	}
	if strings.Contains(out, "ban_user") {
		t.Errorf("deletions --account output shows a moderation event unrelated to the deletion:\n%s", out)
	}
}

func writeDecisions(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "decisions")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestRetireCheckPassesOnlyWhenDrainedAndEveryFailureDecided(t *testing.T) {
	const retired = "leaderboard.invalidate_official.v1"
	db := operationsDatabase(t)
	undecided := insertJob(t, db, otherTenant, retired, "failed", `{"year":2024}`, 0)
	replayedOK := insertJob(t, db, "tadoku/prod", retired, "failed", `{"year":2023}`, 0)
	insertJob(t, db, "tadoku/prod", retired, "completed", `{"year":2023}`, replayedOK)
	insertJob(t, db, "tadoku/prod", "email.send.v1", "pending", idPayload("email_id"), 0)
	pending := insertJob(t, db, "tadoku/prod", retired, "pending", `{"year":2025}`, 0)

	out, err := operate(t, "retire-check", "--type", retired)
	if err == nil {
		t.Fatalf("retire-check passed with a pending row:\n%s", out)
	}
	if !line(out, id(pending), "tadoku/prod", "pending") || !line(out, id(undecided), otherTenant, "failed") {
		t.Errorf("retire-check output lacks the pending row and the undecided failure:\n%s", out)
	}
	if line(out, id(replayedOK)) {
		t.Errorf("retire-check asks about %d, whose replay completed:\n%s", replayedOK, out)
	}

	_, err = db.Pool.Exec(
		t.Context(),
		`update jobs set state = 'completed', completed_at = now() where id = $1`,
		pending,
	)
	if err != nil {
		t.Fatal(err)
	}
	out, err = operate(t, "retire-check", "--type", retired)
	if err == nil || !line(out, id(undecided), otherTenant, "failed") {
		t.Fatalf("retire-check without a decision for %d: error = %v\n%s", undecided, err, out)
	}

	decisions := writeDecisions(t, "# no-replay decisions\n"+id(undecided)+" year 2024 is closed\n")
	stdin, err := os.Open(decisions)
	if err != nil {
		t.Fatal(err)
	}
	saved := os.Stdin
	os.Stdin = stdin
	t.Cleanup(func() {
		os.Stdin = saved
		_ = stdin.Close()
	})
	out, err = operate(t, "retire-check", "--type", retired, "--decisions", "-")
	if err != nil {
		t.Fatalf("retire-check with every failure decided on stdin: %v\n%s", err, out)
	}
	if !line(out, id(undecided), otherTenant, "failed", "no-replay:", "year", "2024", "is", "closed") {
		t.Errorf("retire-check output does not record the decision for %d:\n%s", undecided, out)
	}
	if _, err := operate(t, "retire-check", "--type", "leaderboard.invalidate_officail.v1"); err == nil ||
		!strings.Contains(err.Error(), "does not register") {
		t.Errorf("retire-check of a type the worker does not register: error = %v", err)
	}

	empty := writeDecisions(t, id(undecided)+"\n")
	if _, err := operate(t, "retire-check", "--type", retired, "--decisions", empty); err == nil {
		t.Error("retire-check accepted a decision without a reason")
	}

	twice := writeDecisions(t, id(undecided)+" year 2024 is closed\n"+id(undecided)+" replay it\n")
	if _, err := operate(t, "retire-check", "--type", retired, "--decisions", twice); err == nil ||
		!strings.Contains(err.Error(), "line 2") {
		t.Errorf("retire-check of a job decided twice: error = %v, want one naming line 2", err)
	}
}

func TestRetireCheckAsksOnlyAboutTheNewestFailureOfALineage(t *testing.T) {
	db := operationsDatabase(t)
	root := insertJob(t, db, "tadoku/prod", official, "failed", `{"year":2022}`, 0)
	child := insertJob(t, db, "tadoku/prod", official, "failed", `{"year":2022}`, root)
	leaf := insertJob(t, db, "tadoku/prod", official, "failed", `{"year":2022}`, child)

	out, err := operate(t, "retire-check", "--type", official)
	if err == nil || !line(out, id(leaf)) || line(out, id(root)) || line(out, id(child)) {
		t.Fatalf("retire-check over a failed chain: error = %v, want only leaf %d listed:\n%s", err, leaf, out)
	}

	running := insertJob(t, db, "tadoku/prod", official, "running", `{"year":2022}`, leaf)
	decisions := writeDecisions(t, id(leaf)+" closed\n"+id(running)+" closed\n")
	out, err = operate(t, "retire-check", "--type", official, "--decisions", decisions)
	if err == nil || !line(out, id(running), "tadoku/prod", "running") {
		t.Fatalf("retire-check let a decision waive a running replay: error = %v\n%s", err, out)
	}
}

func TestInspectFindsAJobByIDInAnyState(t *testing.T) {
	db := operationsDatabase(t)
	payload := idPayload("email_id")
	sent := insertJob(t, db, "tadoku/prod", "email.send.v1", "completed", payload, 0)
	other := insertJob(t, db, otherTenant, "email.send.v1", "completed", idPayload("email_id"), 0)

	out, err := operate(t, "inspect", "--tenant", "tadoku/prod", "--id", id(sent))
	if err != nil {
		t.Fatal(err)
	}
	emailID := strings.Split(payload, `"`)[3]
	if !line(out, id(sent), "tadoku/prod", "email.send.v1", "completed") || !strings.Contains(out, emailID) {
		t.Errorf("inspect --id output lacks completed job %d and its email ID:\n%s", sent, out)
	}
	out, err = operate(t, "inspect", "--tenant", "tadoku/prod", "--id", id(other))
	if err != nil || line(out, id(other)) {
		t.Errorf("inspect --id showed job %d of another tenant: error = %v\n%s", other, err, out)
	}
}

func TestUnsupportedFailsWhileUnregisteredWorkIsOutstanding(t *testing.T) {
	db := workerTestDatabase(t)
	t.Setenv("WORKER_BRANCH", "")
	insertJob(t, db, "tadoku/prod", "email.send.v1", "pending", idPayload("email_id"), 0)
	insertJob(t, db, "tadoku/prod", "retired.thing.v1", "failed", `{}`, 0)

	if out, err := operate(t, "unsupported"); err != nil {
		t.Fatalf("unsupported with only failed unsupported rows: %v\n%s", err, out)
	}

	insertJob(t, db, "tadoku/prod", "future.thing.v2", "pending", `{}`, 0)
	out, err := operate(t, "unsupported")
	if err == nil || !strings.Contains(err.Error(), "1 pending") {
		t.Fatalf("unsupported with a pending unregistered job: error = %v\n%s", err, out)
	}
}

func TestHelpDescribesEveryOperation(t *testing.T) {
	for cmd, want := range map[string]string{
		"inspect":      "runtime role",
		"deletions":    "deletion_locked_at",
		"replay":       "--wait",
		"retire-check": "no-replay",
		"unsupported":  "producers emit",
	} {
		for _, flag := range []string{"-h", "--help"} {
			out, err := operate(t, cmd, flag)
			if err != nil || !strings.Contains(out, want) {
				t.Errorf("%s %s: error = %v, output lacks %q:\n%s", cmd, flag, err, want, out)
			}
		}
	}
	out, err := operate(t, "--help")
	if err != nil || !strings.Contains(out, "retire-check") {
		t.Errorf("--help: error = %v, output lacks the subcommands:\n%s", err, out)
	}
	if _, err := operate(t, "unknown"); err == nil {
		t.Error("an unknown subcommand succeeded")
	}
}
