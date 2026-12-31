package jobqueue

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type Repository struct{ db *pgxpool.Pool }

func NewRepository(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

func (r *Repository) Insert(ctx postgres.TxContext, typ jobs.Type, payload json.RawMessage) (int64, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return 0, err
	}
	id, err := queries.New(executor).Enqueue(ctx, queries.EnqueueParams{
		TaskType: string(typ),
		Payload:  payload,
		Now:      postgres.Timestamptz(timex.Now(ctx)),
	})
	if err != nil {
		return 0, fmt.Errorf("enqueue job: %w", err)
	}
	return id, nil
}

func (r *Repository) Claim(ctx context.Context, typ jobs.Type, limit int, lease time.Duration, maxAttempts int) ([]ClaimedJob, error) {
	now := timex.Now(ctx)
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).Claim(ctx, queries.ClaimParams{
		TaskType:    string(typ),
		Component:   postgres.NullableText(componentFromContext(ctx)),
		Now:         postgres.Timestamptz(now),
		MaxAttempts: int32(maxAttempts),
		BatchSize:   int32(limit),
		LeaseMicros: lease.Microseconds(),
	})
	if err != nil {
		return nil, fmt.Errorf("claim jobs: %w", err)
	}

	tasks := make([]ClaimedJob, len(rows))
	for i, row := range rows {
		key, err := tenant.Parse(row.Tenant)
		if err != nil {
			return nil, fmt.Errorf("claim job %d tenant: %w", row.ID, err)
		}
		tasks[i] = ClaimedJob{
			ID:             row.ID,
			Tenant:         key,
			Type:           jobs.Type(row.TaskType),
			Payload:        row.Payload,
			Attempts:       int(row.Attempts),
			Token:          uuid.UUID(row.ClaimToken.Bytes),
			LeaseExpiresAt: row.LeaseExpiresAt.Time,
			Reclaimed:      row.Reclaimed,
		}
	}
	return tasks, nil
}

func (r *Repository) FailExhausted(ctx context.Context, typ jobs.Type, maxAttempts int) ([]ExhaustedJob, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).FailExhausted(ctx, queries.FailExhaustedParams{
		Now:            postgres.Timestamptz(timex.Now(ctx)),
		TaskType:       string(typ),
		Component:      postgres.NullableText(componentFromContext(ctx)),
		MaxAttempts:    int32(maxAttempts),
		ExhaustedError: AttemptsExhausted,
	})
	if err != nil {
		return nil, fmt.Errorf("fail exhausted jobs: %w", err)
	}

	failed := make([]ExhaustedJob, len(rows))
	for i, row := range rows {
		key, err := tenant.Parse(row.Tenant)
		if err != nil {
			return nil, fmt.Errorf("exhausted job tenant: %w", err)
		}
		failed[i] = ExhaustedJob{Tenant: key, Code: row.LastError.String}
	}
	return failed, nil
}

func (r *Repository) Renew(ctx context.Context, task ClaimedJob, lease time.Duration) (time.Time, bool, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return time.Time{}, false, err
	}
	expires, err := queries.New(executor).Renew(ctx, queries.RenewParams{
		LeaseMicros: lease.Microseconds(),
		ID:          task.ID,
		ClaimToken:  postgres.UUID(task.Token),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, false, nil
	}
	if err != nil {
		return time.Time{}, false, err
	}
	return expires.Time, true, nil
}

func (r *Repository) Complete(ctx context.Context, task ClaimedJob) (bool, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return false, err
	}
	count, err := queries.New(executor).Complete(ctx, queries.CompleteParams{
		Now:        postgres.Timestamptz(timex.Now(ctx)),
		ID:         task.ID,
		ClaimToken: postgres.UUID(task.Token),
	})
	return count == 1, err
}

func (r *Repository) Retry(ctx context.Context, task ClaimedJob, next time.Time, code string, maxAttempts int) (bool, error) {
	now := timex.Now(ctx)
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return false, err
	}
	count, err := queries.New(executor).Retry(ctx, queries.RetryParams{
		MaxAttempts:   int32(maxAttempts),
		Now:           postgres.Timestamptz(now),
		NextAttemptAt: postgres.Timestamptz(next),
		ErrorCode:     code,
		ID:            task.ID,
		ClaimToken:    postgres.UUID(task.Token),
	})
	return count == 1, err
}

func (r *Repository) Fail(ctx context.Context, task ClaimedJob, code string) (bool, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return false, err
	}
	count, err := queries.New(executor).Fail(ctx, queries.FailParams{
		Now:        postgres.Timestamptz(timex.Now(ctx)),
		ErrorCode:  code,
		ID:         task.ID,
		ClaimToken: postgres.UUID(task.Token),
	})
	return count == 1, err
}

func (r *Repository) LockReplayLineage(ctx postgres.TxContext, failedID int64, supported []jobs.Type) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	names := make([]string, len(supported))
	for i, typ := range supported {
		names[i] = string(typ)
	}

	_, err = queries.New(executor).LockReplayLineage(ctx, queries.LockReplayLineageParams{
		FailedID:       failedID,
		SupportedTypes: names,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFailed
	}
	if err != nil {
		return fmt.Errorf("lock replay lineage: %w", err)
	}
	return nil
}

func (r *Repository) Replay(ctx postgres.TxContext, failedID int64, actor, reason string) (int64, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return 0, err
	}
	row, err := queries.New(executor).Replay(ctx, queries.ReplayParams{
		Now:      postgres.Timestamptz(timex.Now(ctx)),
		Actor:    actor,
		Reason:   reason,
		FailedID: failedID,
	})
	if err != nil {
		return 0, fmt.Errorf("replay job: %w", err)
	}

	switch {
	case row.ReplayID != 0:
		return row.ReplayID, nil
	case row.BlockerState == "failed":
		return 0, fmt.Errorf("%w as job %d", ErrAlreadyReplayed, row.BlockerID)
	case row.BlockerID != 0:
		return 0, fmt.Errorf("%w: job %d is %s", ErrLineageBlocked, row.BlockerID, row.BlockerState)
	default:
		return 0, ErrNotFailed
	}
}

func (r *Repository) CleanupCompleted(ctx context.Context, cutoff time.Time, limit int) (int64, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return 0, err
	}
	return queries.New(executor).CleanupCompleted(ctx, queries.CleanupCompletedParams{
		Cutoff:    postgres.Timestamptz(cutoff),
		BatchSize: int32(limit),
	})
}

func (r *Repository) Tenants(ctx context.Context) ([]tenant.Key, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).Tenants(ctx)
	if err != nil {
		return nil, err
	}
	keys := make([]tenant.Key, 0, len(rows))
	for _, value := range rows {
		key, err := tenant.Parse(value)
		if err != nil {
			return nil, err
		}
		keys = append(keys, key)
	}
	return keys, nil
}

func (r *Repository) Stats(ctx context.Context, typ jobs.Type) (Stats, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return Stats{}, err
	}
	row, err := queries.New(executor).Stats(ctx, queries.StatsParams{
		TaskType:  string(typ),
		Component: postgres.NullableText(componentFromContext(ctx)),
	})
	if err != nil {
		return Stats{}, err
	}
	stats := Stats{Pending: row.Pending, Failed: row.Failed}
	if row.OldestDueAt.Valid {
		instant := row.OldestDueAt.Time
		stats.OldestDueAt = &instant
	}
	return stats, nil
}

func (r *Repository) UnsupportedStats(ctx context.Context, known []jobs.Type) (UnsupportedStats, error) {
	names := make([]string, len(known))
	for i, typ := range known {
		names[i] = string(typ)
	}
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return UnsupportedStats{}, err
	}
	row, err := queries.New(executor).UnsupportedStats(ctx, queries.UnsupportedStatsParams{
		KnownTypes: names,
		Component:  postgres.NullableText(componentFromContext(ctx)),
	})
	if err != nil {
		return UnsupportedStats{}, err
	}
	stats := UnsupportedStats{Pending: row.Pending, Running: row.Running, Failed: row.Failed}
	if row.OldestDueAt.Valid {
		instant := row.OldestDueAt.Time
		stats.OldestDueAt = &instant
	}
	return stats, nil
}

func (r *Repository) HasActiveClaim(ctx postgres.TxContext, key tenant.TestKey) (bool, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return false, err
	}
	return queries.New(executor).HasActiveClaim(ctx, queries.HasActiveClaimParams{
		Tenant: key.String(), Now: postgres.Timestamptz(timex.Now(ctx)),
	})
}
