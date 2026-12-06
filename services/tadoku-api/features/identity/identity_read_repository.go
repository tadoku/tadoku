package identity

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/identity/reads"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

type readRepository struct{ pool *pgxpool.Pool }

func (r *readRepository) find(ctx context.Context, id uuid.UUID) (Account, error) {
	executor, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return Account{}, err
	}
	row, err := queries.New(executor).FindAccount(ctx, postgres.UUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Account{}, errx.NewNotFoundError("identity not found")
	}
	if err != nil {
		return Account{}, fmt.Errorf("find account: %w", err)
	}
	return Account{
		ID:          uuid.UUID(row.UserID.Bytes),
		Email:       Email{value: row.Email},
		DisplayName: DisplayName{value: row.DisplayName},
		CreatedAt:   row.CreatedAt.Time,
	}, nil
}

func (r *readRepository) list(ctx context.Context, query string, after uuid.UUID, limit int) ([]Account, error) {
	executor, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).ListAccounts(ctx, queries.ListAccountsParams{
		AfterID:   postgres.UUID(after),
		Query:     query,
		PageLimit: int32(limit),
	})
	if err != nil {
		return nil, fmt.Errorf("list accounts: %w", err)
	}
	accounts := make([]Account, 0, len(rows))
	for _, row := range rows {
		accounts = append(accounts, Account{
			ID:          uuid.UUID(row.UserID.Bytes),
			Email:       Email{value: row.Email},
			DisplayName: DisplayName{value: row.DisplayName},
			CreatedAt:   row.CreatedAt.Time,
		})
	}
	return accounts, nil
}

func (r *readRepository) listNewestFirst(ctx context.Context, query string, page paging.Page) (AccountList, error) {
	executor, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return AccountList{}, err
	}

	rows, err := queries.New(executor).ListAccountsNewestFirst(ctx, queries.ListAccountsNewestFirstParams{
		Query:      query,
		PageOffset: page.Offset(),
		PageLimit:  int32(page.Size()),
	})
	if err != nil {
		return AccountList{}, fmt.Errorf("list accounts newest first: %w", err)
	}

	list := AccountList{Accounts: make([]Account, 0, len(rows))}
	for _, row := range rows {
		list.TotalSize = int(row.TotalSize)
		if !row.UserID.Valid {
			continue
		}
		list.Accounts = append(list.Accounts, Account{
			ID:          uuid.UUID(row.UserID.Bytes),
			Email:       Email{value: row.Email},
			DisplayName: DisplayName{value: row.DisplayName},
			CreatedAt:   row.CreatedAt.Time,
		})
	}
	return list, nil
}
