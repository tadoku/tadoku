package logs

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

func (r *LogsRepository) UserContestLogViews(ctx context.Context, userID uuid.UUID) ([]removalView, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).ReadUserContestLogViews(ctx, postgres.UUID(userID))
	if err != nil {
		return nil, err
	}

	views := make([]removalView, 0, len(rows))
	for _, row := range rows {
		views = append(views, removalView{
			view:                 contestLogViewFromRow(queries.ReadContestLogViewsRow(row)),
			corrected:            row.CorrectedAt.Valid,
			correctedDescription: postgres.TextPointer(row.CorrectedDescription),
		})
	}
	return views, nil
}

func (r *LogsRepository) DeleteUserContestLogsOutsideFinishedContests(
	ctx context.Context,
	userID uuid.UUID,
	earliestUnfinishedContestEnd time.Time,
) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	return queries.New(executor).DeleteUserContestLogsOutsideFinishedContests(
		ctx,
		queries.DeleteUserContestLogsOutsideFinishedContestsParams{
			UserID:                       postgres.UUID(userID),
			EarliestUnfinishedContestEnd: pgtype.Date{Time: earliestUnfinishedContestEnd, Valid: true},
		},
	)
}

func (r *LogsRepository) FreezeUserContestHistory(ctx context.Context, userID uuid.UUID, now time.Time) (int, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return 0, err
	}
	frozen, err := queries.New(executor).FreezeUserContestHistory(ctx, queries.FreezeUserContestHistoryParams{
		FrozenAt: postgres.Timestamp(now),
		UserID:   postgres.UUID(userID),
	})
	return int(frozen), err
}

// ClearUserContestLogContent removes tags and, for v2 deletions, corrected descriptions.
func (r *LogsRepository) ClearUserContestLogContent(
	ctx context.Context,
	userID uuid.UUID,
	clearCorrections bool,
) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	return queries.New(executor).ClearUserContestLogContent(ctx, queries.ClearUserContestLogContentParams{
		UserID:           postgres.UUID(userID),
		ClearCorrections: clearCorrections,
	})
}

func (r *LogsRepository) DeleteUserTags(ctx context.Context, userID uuid.UUID) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	return queries.New(executor).DeleteUserLogTags(ctx, postgres.UUID(userID))
}

func (r *LogsRepository) DeleteUserLogsOutsideContests(ctx context.Context, userID uuid.UUID) (int, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return 0, err
	}
	deleted, err := queries.New(executor).DeleteUserLogsOutsideContests(ctx, postgres.UUID(userID))
	return int(deleted), err
}
