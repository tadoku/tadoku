package identity

import (
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

func TestExpiryPurgesSignInsOlderThanNinetyDaysWhetherOrNotTheAccountExists(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, time.December, 5, 12, 0, 0, 0, time.UTC)
	tenantCtx := timex.WithClock(tenant.WithKey(t.Context(), tenant.Production()), timex.NewClock(now))

	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})

	cutoff := now.Add(-90 * 24 * time.Hour)
	_, err = db.Pool.Exec(tenantCtx, `
		insert into users (tenant, id, display_name, created_at, updated_at)
		values
			('tadoku/prod', '11111111-1111-4111-8111-111111111111', 'Reader', now(), now()),
			('tadoku/prod', '22222222-2222-4222-8222-222222222222', 'Deleted participant', now(), now());

		insert into accounts (tenant, user_id, email, email_normalized, password_hash, created_at)
		values
			('tadoku/prod', '11111111-1111-4111-8111-111111111111', 'reader@example.test',
				'reader@example.test', 'hash', now()),
			('tadoku/prod', '22222222-2222-4222-8222-222222222222', 'deleted@example.test',
				'deleted@example.test', 'hash', now());`)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Pool.Exec(tenantCtx, `
		insert into sign_ins (tenant, user_id, signed_in_at, method, browser, os)
		values
			('tadoku/prod', '11111111-1111-4111-8111-111111111111', $1, 'password', 'other', 'other'),
			('tadoku/prod', '11111111-1111-4111-8111-111111111111', $2, 'password', 'other', 'other'),
			('tadoku/prod', '22222222-2222-4222-8222-222222222222', $1, 'password', 'other', 'other'),
			('tadoku/prod', '22222222-2222-4222-8222-222222222222', $2, 'password', 'other', 'other')`,
		cutoff,
		cutoff.Add(-time.Microsecond),
	)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Pool.Exec(tenantCtx, `
		delete from accounts
		where tenant = 'tadoku/prod'
			and user_id = '22222222-2222-4222-8222-222222222222'`)
	if err != nil {
		t.Fatal(err)
	}

	if err := NewExpiry(NewRepository(db.AppPool)).PurgeSignIns(tenantCtx); err != nil {
		t.Fatal(err)
	}

	rows, err := db.Pool.Query(tenantCtx, `
		select user_id::text, signed_in_at
		from sign_ins
		order by user_id`)
	if err != nil {
		t.Fatal(err)
	}
	kept, err := pgx.CollectRows(rows, pgx.RowToStructByPos[keptSignIn])
	if err != nil {
		t.Fatal(err)
	}

	want := []keptSignIn{
		{UserID: "11111111-1111-4111-8111-111111111111", SignedInAt: cutoff},
		{UserID: "22222222-2222-4222-8222-222222222222", SignedInAt: cutoff},
	}
	if len(kept) != len(want) {
		t.Fatalf("sign-ins kept = %v, want each user's one at the cutoff %v", kept, want)
	}
	for i := range want {
		if kept[i].UserID != want[i].UserID || !kept[i].SignedInAt.Equal(want[i].SignedInAt) {
			t.Errorf("sign-in %d kept = %v, want %v", i, kept[i], want[i])
		}
	}
}

type keptSignIn struct {
	UserID     string
	SignedInAt time.Time
}
