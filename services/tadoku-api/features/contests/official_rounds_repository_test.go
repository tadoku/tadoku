package contests_test

import (
	"strings"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

const (
	roundOwnerA = "aaaaaaaa-0000-4000-8000-000000000001"
	roundOwnerB = "bbbbbbbb-0000-4000-8000-000000000001"

	insertRoundSQL = `insert into contests (tenant, owner_user_id, owner_user_display_name, private, contest_start,
		contest_end, registration_end, title, activity_type_id_allow_list, official, deleted_at)
		values ($1, $2, 'Owner', false, $3::date, $3::date + 30, $3::date + 23, 'Earlier contest', '{1,2}', $4, $5)`
)

type earlierContest struct {
	tenant     string
	owner      string
	start      string
	unofficial bool
	deletedAt  any
}

func newRoundsDatabase(t *testing.T, contests ...earlierContest) *testpostgres.Database {
	t.Helper()

	db, err := testpostgres.New(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})

	_, err = db.Pool.Exec(t.Context(), `
		insert into tenants (key, kind)
		values
			('rounds/main', 'test'),
			('rounds/other', 'test')`)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Pool.Exec(t.Context(), `
		insert into users (tenant, id, display_name)
		select tenants.key, owners.id, owners.name
		from tenants
		cross join (values ($1::uuid, 'Owner A'), ($2::uuid, 'Owner B')) as owners (id, name)
		where tenants.kind = 'test'`,
		roundOwnerA,
		roundOwnerB,
	)
	if err != nil {
		t.Fatal(err)
	}
	for _, contest := range contests {
		_, err := db.Pool.Exec(t.Context(), insertRoundSQL,
			contest.tenant, contest.owner, contest.start, !contest.unofficial, contest.deletedAt)
		if err != nil {
			t.Fatal(err)
		}
	}
	return db
}

// runRoundJob runs the scheduled job's command as the job does: as the owner role, which bypasses row security, with
// the tenant set for one implicit transaction.
func runRoundJob(t *testing.T, db *testpostgres.Database, tenant, round string) error {
	t.Helper()

	_, err := db.Pool.Exec(t.Context(), `select set_config('tadoku.tenant', '`+tenant+`', true);
		select create_contest_round(`+round+`, 2027);`)
	return err
}

func roundOwners(t *testing.T, db *testpostgres.Database, title string) string {
	t.Helper()

	var owners string
	err := db.Pool.QueryRow(t.Context(), `
		select coalesce(string_agg(tenant || ' ' || owner_user_id, ', '), '')
		from contests
		where title = $1
			and official
			and not private
			and deleted_at is null`,
		title,
	).Scan(&owners)
	if err != nil {
		t.Fatal(err)
	}
	return owners
}

func TestOfficialRoundTakesThePreviousRoundsOwner(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name     string
		tenant   string
		contests []earlierContest
		want     string
	}{
		{
			name:   "latest round",
			tenant: "rounds/main",
			contests: []earlierContest{
				{tenant: "rounds/main", owner: roundOwnerB, start: "2027-01-01"},
				{tenant: "rounds/main", owner: roundOwnerA, start: "2026-11-01"},
				{tenant: "rounds/main", owner: roundOwnerA, start: "2027-02-01", unofficial: true},
			},
			want: roundOwnerB,
		},
		{
			name:   "latest round is deleted",
			tenant: "rounds/main",
			contests: []earlierContest{
				{tenant: "rounds/main", owner: roundOwnerA, start: "2026-11-01"},
				{tenant: "rounds/main", owner: roundOwnerB, start: "2027-01-01", deletedAt: "2027-01-02"},
			},
			want: roundOwnerA,
		},
		{
			name:   "another tenant has a later round",
			tenant: "rounds/main",
			contests: []earlierContest{
				{tenant: "rounds/main", owner: roundOwnerA, start: "2026-11-01"},
				{tenant: "rounds/other", owner: roundOwnerB, start: "2027-01-01"},
			},
			want: roundOwnerA,
		},
		{
			name:   "job runs in another tenant",
			tenant: "rounds/other",
			contests: []earlierContest{
				{tenant: "rounds/other", owner: roundOwnerB, start: "2026-11-01"},
				{tenant: "rounds/main", owner: roundOwnerA, start: "2027-01-01"},
			},
			want: roundOwnerB,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			db := newRoundsDatabase(t, test.contests...)
			want := test.tenant + " " + test.want

			if err := runRoundJob(t, db, test.tenant, "2"); err != nil {
				t.Fatalf("create round 2: %v", err)
			}
			if got := roundOwners(t, db, "2027 Round 2"); got != want {
				t.Errorf("round 2: tenant and owner = %q, want %q", got, want)
			}

			_, err := db.Pool.Exec(
				t.Context(),
				`update contests set deleted_at = now() where title = 'Earlier contest'`,
			)
			if err != nil {
				t.Fatal(err)
			}
			if err := runRoundJob(t, db, test.tenant, "3"); err != nil {
				t.Fatalf("create round 3: %v", err)
			}
			if got := roundOwners(t, db, "2027 Round 3"); got != want {
				t.Errorf("round 3: tenant and owner = %q, want %q", got, want)
			}
		})
	}
}

func TestOfficialRoundJobFailsWithoutAPreviousRound(t *testing.T) {
	t.Parallel()
	db := newRoundsDatabase(t,
		earlierContest{tenant: "rounds/main", owner: roundOwnerA, start: "2027-01-01", deletedAt: "2027-01-02"},
		earlierContest{tenant: "rounds/main", owner: roundOwnerA, start: "2027-01-01", unofficial: true},
		earlierContest{tenant: "rounds/other", owner: roundOwnerB, start: "2027-01-01"},
	)

	err := runRoundJob(t, db, "rounds/main", "2")

	if err == nil || !strings.Contains(err.Error(), "no earlier official round") {
		t.Errorf("error = %v, want no earlier official round", err)
	}
	if got := roundOwners(t, db, "2027 Round 2"); got != "" {
		t.Errorf("created a round for %q, want none", got)
	}
}

func TestOfficialRoundJobFailsWhenTheInsertFails(t *testing.T) {
	t.Parallel()
	db := newRoundsDatabase(t, earlierContest{tenant: "rounds/main", owner: roundOwnerA, start: "2027-01-01"})
	_, err := db.Pool.Exec(t.Context(),
		`alter table contests add constraint contests_reject_round check (title <> '2027 Round 2')`)
	if err != nil {
		t.Fatal(err)
	}

	err = runRoundJob(t, db, "rounds/main", "2")

	if err == nil || !strings.Contains(err.Error(), "contests_reject_round") {
		t.Errorf("error = %v, want the insert's constraint violation", err)
	}
}
