package jobqueue

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func (r *Repository) RowSecurityActive(ctx context.Context) (bool, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return false, err
	}
	return queries.New(executor).RowSecurityActive(ctx)
}

func (r *Repository) CountJobs(ctx context.Context, filter *string) ([]JobCount, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).CountJobs(ctx, postgres.NullableText(filter))
	if err != nil {
		return nil, err
	}
	counts := make([]JobCount, len(rows))
	for i, row := range rows {
		counts[i] = JobCount{Tenant: row.Tenant, Type: jobs.Type(row.TaskType), State: row.State, Jobs: row.Jobs}
	}
	return counts, nil
}

func (r *Repository) OutstandingJobs(ctx context.Context, filter string) ([]JobDetail, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).OutstandingJobs(ctx, filter)
	if err != nil {
		return nil, err
	}
	details := make([]JobDetail, len(rows))
	for i, row := range rows {
		details[i] = jobDetail(row)
	}
	return details, nil
}

func (r *Repository) FindJob(ctx context.Context, id int64) ([]JobDetail, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).FindJob(ctx, id)
	if err != nil {
		return nil, err
	}
	details := make([]JobDetail, len(rows))
	for i, row := range rows {
		details[i] = jobDetail(queries.OutstandingJobsRow(row))
	}
	return details, nil
}

func jobDetail(row queries.OutstandingJobsRow) JobDetail {
	return JobDetail{
		ID:             row.ID,
		Tenant:         row.Tenant,
		Type:           jobs.Type(row.TaskType),
		State:          row.State,
		Attempts:       row.Attempts,
		NextAttemptAt:  postgres.TimestamptzPointer(row.NextAttemptAt),
		LeaseExpiresAt: postgres.TimestamptzPointer(row.LeaseExpiresAt),
		FailedAt:       postgres.TimestamptzPointer(row.FailedAt),
		LastError:      postgres.TextPointer(row.LastError),
		ReplayOf:       postgres.Int8Pointer(row.ReplayOfID),
		Payload:        row.Payload,
	}
}

func (r *Repository) RetirementBlockers(ctx context.Context, typ jobs.Type) ([]RetirementBlocker, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).RetirementBlockers(ctx, string(typ))
	if err != nil {
		return nil, err
	}
	blockers := make([]RetirementBlocker, len(rows))
	for i, row := range rows {
		blockers[i] = RetirementBlocker{
			ID:        row.ID,
			Tenant:    row.Tenant,
			State:     row.State,
			LastError: postgres.TextPointer(row.LastError),
		}
	}
	return blockers, nil
}

func (r *Repository) Outcome(ctx context.Context, id int64) (Outcome, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return Outcome{}, err
	}
	row, err := queries.New(executor).JobOutcome(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Outcome{}, errx.NewNotFoundError("job not found")
	}
	if err != nil {
		return Outcome{}, err
	}
	return Outcome{State: row.State, LastError: row.LastError}, nil
}
