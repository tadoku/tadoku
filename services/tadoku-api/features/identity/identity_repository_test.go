package identity

import (
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

func TestExpiryPurgesSignInsOlderThanNinetyDays(t *testing.T) {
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
		values ('tadoku/prod', '11111111-1111-4111-8111-111111111111', 'Reader', now(), now());

		insert into accounts (tenant, user_id, email, email_normalized, password_hash, created_at)
		values ('tadoku/prod', '11111111-1111-4111-8111-111111111111', 'reader@example.test',
			'reader@example.test', 'hash', now());`)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Pool.Exec(tenantCtx, `
		insert into sign_ins (tenant, user_id, signed_in_at, method, browser, os)
		values
			('tadoku/prod', '11111111-1111-4111-8111-111111111111', $1, 'password', 'other', 'other'),
			('tadoku/prod', '11111111-1111-4111-8111-111111111111', $2, 'password', 'other', 'other')`,
		cutoff,
		cutoff.Add(-time.Microsecond),
	)
	if err != nil {
		t.Fatal(err)
	}

	if err := NewExpiry(NewRepository(db.AppPool)).PurgeSignIns(tenantCtx); err != nil {
		t.Fatal(err)
	}

	rows, err := db.Pool.Query(tenantCtx, `select signed_in_at from sign_ins`)
	if err != nil {
		t.Fatal(err)
	}
	kept, err := pgx.CollectRows(rows, pgx.RowTo[time.Time])
	if err != nil {
		t.Fatal(err)
	}
	if len(kept) != 1 || !kept[0].Equal(cutoff) {
		t.Errorf("sign-ins kept = %v, want only the one at the cutoff %v", kept, cutoff)
	}
}
