package logs

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

func (r *LogsRepository) ContestLogViews(
	ctx context.Context,
	logID uuid.UUID,
	contestID *uuid.UUID,
) ([]contestLogView, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).ReadContestLogViews(ctx, queries.ReadContestLogViewsParams{
		LogID:     postgres.UUID(logID),
		ContestID: postgres.NullableUUID(contestID),
	})
	if err != nil {
		return nil, err
	}

	views := make([]contestLogView, 0, len(rows))
	for _, row := range rows {
		views = append(views, contestLogViewFromRow(row))
	}
	return views, nil
}

func contestLogViewFromRow(row queries.ReadContestLogViewsRow) contestLogView {
	return contestLogView{
		ContestID: uuid.UUID(row.ContestID.Bytes),
		Log: Log{
			ID:              uuid.UUID(row.ID.Bytes),
			UserID:          uuid.UUID(row.UserID.Bytes),
			UserDisplayName: &row.UserDisplayName,
			LanguageCode:    row.LanguageCode,
			LanguageName:    row.LanguageName,
			Activity:        activities.Activity{ID: int32(row.ActivityID)},
			UnitName:        unitName(int32(row.ActivityID), row.UnitKey, row.LanguageCode),
			Description:     postgres.TextPointer(row.Description),
			CreatedAt:       row.CreatedAt.Time,
			Tags:            row.Tags,
			Tracking: logscore.Tracking{
				Amount:          measuredAmount(row.UnitKey, row.Amount),
				DurationSeconds: postgres.Int4Pointer(row.DurationSeconds),
				Score:           row.Score,
			},
		},
	}
}

func (r *LogsRepository) CorrectContestLog(ctx postgres.TxContext, contestID uuid.UUID, log Log, at time.Time) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	p := trackingParams(log.Tracking)
	count, err := queries.New(executor).CorrectContestLog(ctx, queries.CorrectContestLogParams{
		ContestID:            postgres.UUID(contestID),
		LogID:                postgres.UUID(log.ID),
		UnitKey:              p.unitKey,
		Amount:               p.amount,
		DurationSeconds:      p.duration,
		ComputedScore:        pgtype.Float4{Float32: log.Tracking.Score, Valid: true},
		ScoreRuleSetID:       p.ruleSetID,
		ScoreRuleIds:         p.ruleIDs,
		ScoreRates:           p.rates,
		ScoreSource:          p.source,
		Tags:                 log.Tags,
		CorrectedAt:          postgres.Timestamptz(at),
		CorrectedDescription: postgres.NullableText(log.Description),
	})
	if err != nil {
		return err
	}
	if count == 0 {
		return ErrLogNotFound
	}
	return nil
}
