package profile

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/deleteduser"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/profile"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

type Repository struct {
	db *pgxpool.Pool
}

func NewRepository(db *pgxpool.Pool) *Repository {
	return &Repository{db: db}
}

func (r *Repository) SynchronizeUser(
	ctx context.Context,
	userID uuid.UUID,
	displayName string,
	sessionCreatedAt time.Time,
	now time.Time,
) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	_, err = queries.New(executor).SynchronizeUser(ctx, queries.SynchronizeUserParams{
		ID:               postgres.UUID(userID),
		DisplayName:      displayName,
		SessionCreatedAt: postgres.Timestamp(sessionCreatedAt),
		CreatedAt:        postgres.Timestamp(now),
		UpdatedAt:        postgres.Timestamp(now),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrAccountDeletionInProgress
	}
	if err != nil {
		return fmt.Errorf("synchronize local user: %w", err)
	}
	return nil
}

func (r *Repository) LockUser(ctx context.Context, userID uuid.UUID) (userDeletionState, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return userDeletionState{}, err
	}
	user, err := queries.New(executor).LockUser(ctx, postgres.UUID(userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return userDeletionState{}, ErrLocalUserNotFound
	}
	if err != nil {
		return userDeletionState{}, fmt.Errorf("lock local user: %w", err)
	}
	return userDeletionState{
		DeletionLocked: user.DeletionLockedAt.Valid,
		Deleted:        user.DeletedAt.Valid,
	}, nil
}

func (r *Repository) DeletionState(ctx context.Context, userID uuid.UUID) (userDeletionState, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return userDeletionState{}, err
	}
	user, err := queries.New(executor).ReadUserDeletionState(ctx, postgres.UUID(userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return userDeletionState{}, ErrLocalUserNotFound
	}
	if err != nil {
		return userDeletionState{}, fmt.Errorf("read local user deletion state: %w", err)
	}
	return userDeletionState{
		DeletionLocked: user.DeletionLockedAt.Valid,
		Deleted:        user.DeletedAt.Valid,
	}, nil
}

func (r *Repository) FindDeletedUser(ctx context.Context, userID uuid.UUID) (DeletedUser, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return DeletedUser{}, err
	}
	user, err := queries.New(executor).FindDeletedUser(ctx, postgres.UUID(userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return DeletedUser{}, ErrLocalUserNotFound
	}
	if err != nil {
		return DeletedUser{}, fmt.Errorf("find deleted user: %w", err)
	}
	return DeletedUser{ID: userID, DisplayName: user.DisplayName, DeletedAt: user.DeletedAt.Time}, nil
}

func (r *Repository) MarkDeletionLocked(ctx context.Context, userID uuid.UUID, now time.Time) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	return queries.New(executor).MarkUserDeletionLocked(ctx, queries.MarkUserDeletionLockedParams{
		ID:  postgres.UUID(userID),
		Now: postgres.Timestamp(now),
	})
}

func (r *Repository) Tombstone(ctx context.Context, userID uuid.UUID, now time.Time) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	return queries.New(executor).TombstoneUser(ctx, queries.TombstoneUserParams{
		DisplayName: deleteduser.ParticipantName,
		ID:          postgres.UUID(userID),
		Now:         postgres.Timestamp(now),
	})
}

func (r *Repository) DisplayNames(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]string, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	values := make([]pgtype.UUID, len(ids))
	for i, id := range ids {
		values[i] = postgres.UUID(id)
	}
	rows, err := queries.New(executor).FindUserDisplayNames(ctx, values)
	if err != nil {
		return nil, fmt.Errorf("fetch user display names: %w", err)
	}
	names := make(map[uuid.UUID]string, len(rows))
	for _, row := range rows {
		names[uuid.UUID(row.ID.Bytes)] = row.DisplayName
	}
	return names, nil
}

func (r *Repository) ListDeletions(ctx context.Context, account *uuid.UUID) ([]Deletion, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).ListDeletions(ctx, queries.ListDeletionsParams{
		TaskTypes: []string{string(jobs.AccountDeleteV1), string(jobs.AccountDeleteV2)},
		AccountID: postgres.NullableUUID(account),
	})
	if err != nil {
		return nil, fmt.Errorf("list deletions: %w", err)
	}
	deletions := make([]Deletion, len(rows))
	for i, row := range rows {
		deletions[i] = Deletion{
			UserID:   row.ID.Bytes,
			LockedAt: row.DeletionLockedAt.Time,
			Deleted:  postgres.TimestampPointer(row.DeletedAt),
		}
		if row.JobID.Valid {
			deletions[i].Job = &DeletionJob{
				ID:        row.JobID.Int64,
				State:     row.JobState.String,
				Attempts:  row.JobAttempts.Int32,
				LastError: postgres.TextPointer(row.JobLastError),
				ReplayOf:  postgres.Int8Pointer(row.JobReplayOfID),
			}
		}
	}
	return deletions, nil
}
