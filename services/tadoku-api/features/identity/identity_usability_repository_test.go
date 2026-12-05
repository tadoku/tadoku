package identity

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

type accountFlags struct {
	state           string
	deleted, locked bool
}

// rowCounter records how many rows an :exec statement matched, which its generated method discards.
type rowCounter struct {
	queries.DBTX
	rows int64
}

func (c *rowCounter) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	tag, err := c.DBTX.Exec(ctx, sql, args...)
	c.rows = tag.RowsAffected()
	return tag, err
}

func TestUsabilityGuardsMatchDomainRule(t *testing.T) {
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	db, err := testpostgres.New(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	repository := NewRepository(db.AppPool)
	reads := &readRepository{pool: db.AppPool}
	now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)

	guards := []struct {
		name    string
		differs func(accountFlags) bool
		matches func(credentials) (bool, error)
	}{
		{
			name: "CreateSession",
			matches: func(c credentials) (bool, error) {
				session := AuthenticatedSession{Account: c.account, AuthenticatedAt: now, ExpiresAt: now.Add(time.Hour)}
				err := repository.createSession(
					ctx,
					session,
					"token-"+c.account.ID.String(),
					c.passwordHash,
					signInPassword,
					Device{},
				)
				if errors.Is(err, ErrWrongPassword) {
					return false, nil
				}
				return err == nil, err
			},
		},
		{
			name: "LockRecoveryAccount",
			matches: func(c credentials) (bool, error) {
				_, err := repository.lockRecoveryAccount(ctx, c.account.Email)
				if errors.Is(err, errAccountNotFound) {
					return false, nil
				}
				return err == nil, err
			},
		},
		{
			name: "LockAccount",
			matches: func(c credentials) (bool, error) {
				_, err := repository.lockAccount(ctx, c.account.ID)
				if errors.Is(err, errAccountNotFound) {
					return false, nil
				}
				return err == nil, err
			},
		},
		{
			name: "account reads list a deletion-locked user until the deletion job completes",
			differs: func(f accountFlags) bool {
				return f.state == "active" && !f.deleted && f.locked
			},
			matches: func(c credentials) (bool, error) {
				_, err := reads.find(ctx, c.account.ID)
				if errx.KindOf(err) == errx.NotFound {
					return false, nil
				}
				return err == nil, err
			},
		},
		{
			name: "filing's account lock accepts an inactive account so it can be filed for deletion",
			differs: func(f accountFlags) bool {
				return f.state == "inactive" && !f.deleted && !f.locked
			},
			matches: func(c credentials) (bool, error) {
				executor, err := postgres.Executor(ctx, db.AppPool)
				if err != nil {
					return false, err
				}
				counter := &rowCounter{DBTX: executor}
				err = queries.New(counter).LockAccountForRequest(ctx, postgres.UUID(c.account.ID))
				return counter.rows == 1, err
			},
		},
	}

	n := 0
	for _, state := range []string{"active", "inactive"} {
		for _, deleted := range []bool{false, true} {
			for _, locked := range []bool{false, true} {
				n++
				flags := accountFlags{state: state, deleted: deleted, locked: locked}
				id := uuid.MustParse(fmt.Sprintf("00000000-0000-4000-8000-%012d", n))
				email := fmt.Sprintf("usability-%d@example.test", n)
				if _, err := db.Pool.Exec(ctx, `
					insert into users (tenant, id, display_name, created_at, updated_at, deleted_at, deletion_locked_at)
					values (
						'tadoku/prod',
						$1,
						$2,
						$3,
						$3,
						case
							when $4::boolean then $3::timestamp
						end,
						case
							when $5::boolean then $3::timestamp
						end
					)`,
					id, fmt.Sprintf("Usability %d", n), now, deleted, locked); err != nil {
					t.Fatal(err)
				}
				if _, err := db.Pool.Exec(ctx, `
					insert into accounts (tenant, user_id, email, email_normalized, password_hash, state)
					values ('tadoku/prod', $1, $2, $2, 'fixture-hash', $3)`,
					id, email, state); err != nil {
					t.Fatal(err)
				}

				account, err := repository.credentials(ctx, Email{email})
				if err != nil {
					t.Fatal(err)
				}
				usable := account.status.usable()
				for _, guard := range guards {
					want := usable
					if guard.differs != nil && guard.differs(flags) {
						want = !usable
					}
					got, err := guard.matches(account)
					if err != nil {
						t.Fatalf("%s for %+v: %v", guard.name, flags, err)
					}
					if got != want {
						t.Errorf(
							"%s for %+v matched = %v, want %v (Go usable = %v)",
							guard.name,
							flags,
							got,
							want,
							usable,
						)
					}
				}
			}
		}
	}
}
