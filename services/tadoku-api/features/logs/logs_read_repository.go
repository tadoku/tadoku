package logs

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (r *LogsRepository) ListUserLanguageCodes(ctx context.Context, userID uuid.UUID) ([]string, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	codes, err := queries.New(executor).ListDistinctLanguageCodesForUser(ctx, postgres.UUID(userID))
	if err != nil {
		return nil, fmt.Errorf("list user log languages: %w", err)
	}
	return codes, nil
}

func (r *LogsRepository) ListTagSuggestions(ctx context.Context, userID uuid.UUID, query string) ([]TagSuggestion, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListTagSuggestionsForUser(ctx, queries.ListTagSuggestionsForUserParams{
		UserID: postgres.UUID(userID),
		Query:  pgtype.Text{String: query, Valid: true},
	})
	if err != nil {
		return nil, fmt.Errorf("list tag suggestions: %w", err)
	}

	result := make([]TagSuggestion, 0, len(rows))
	for _, row := range rows {
		result = append(result, TagSuggestion{Tag: row.Tag, Count: int(row.UsageCount)})
	}
	return result, nil
}

func (r *LogsRepository) FindLog(ctx context.Context, id uuid.UUID, includeDeleted bool) (*Log, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	row, err := queries.New(executor).FindLogByID(ctx, queries.FindLogByIDParams{
		ID:             postgres.UUID(id),
		IncludeDeleted: includeDeleted,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrLogNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find log: %w", err)
	}

	tracking := logscore.Tracking{
		Amount:          measuredAmount(row.UnitKey, row.Amount, row.Modifier),
		DurationSeconds: postgres.Int4Pointer(row.DurationSeconds),
		Score:           row.Score.Float32,
		RuleSetID:       postgres.UUIDPointer(row.ScoreRuleSetID),
		Rules:           appliedRules(row.ScoreRuleIds, row.ScoreRates),
		Source:          row.ScoreSource.String,
	}

	return &Log{
		ID:              uuid.UUID(row.ID.Bytes),
		UserID:          uuid.UUID(row.UserID.Bytes),
		Description:     postgres.TextPointer(row.Description),
		LanguageCode:    row.LanguageCode,
		LanguageName:    row.LanguageName,
		Activity:        activities.Activity{ID: int32(row.ActivityID)},
		UnitName:        unitName(int32(row.ActivityID), row.UnitKey, row.LanguageCode),
		Tags:            row.Tags,
		CreatedAt:       row.CreatedAt.Time,
		Deleted:         row.DeletedAt.Valid,
		UserDisplayName: &row.UserDisplayName,
		Tracking:        tracking,
	}, nil
}

func (r *LogsRepository) ListUserLogs(ctx context.Context, parameters UserLogsParameters) (*LogList, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListLogsForUser(ctx, queries.ListLogsForUserParams{
		UserID:         postgres.UUID(parameters.UserID),
		StartFrom:      parameters.Page.Offset32(),
		PageSize:       int32(parameters.Page.Size()),
		IncludeDeleted: parameters.IncludeDeleted,
		CreatedOn:      postgres.NullableDate(parameters.CreatedOn),
	})
	if err != nil {
		return nil, fmt.Errorf("list logs: %w", err)
	}

	result := &LogList{Logs: make([]Log, 0, len(rows))}
	for _, row := range rows {
		result.TotalSize = int(row.TotalSize)
		if !row.ID.Valid {
			continue
		}
		result.Logs = append(result.Logs, Log{
			ID:           uuid.UUID(row.ID.Bytes),
			UserID:       uuid.UUID(row.UserID.Bytes),
			Description:  postgres.TextPointer(row.Description),
			LanguageCode: row.LanguageCode.String,
			LanguageName: row.LanguageName.String,
			Activity:     activities.Activity{ID: int32(row.ActivityID.Int16)},
			UnitName:     unitName(int32(row.ActivityID.Int16), row.UnitKey.String, row.LanguageCode.String),
			Tags:         row.Tags,
			CreatedAt:    row.CreatedAt.Time,
			Deleted:      row.DeletedAt.Valid,
			Tracking: logscore.Tracking{
				Amount:          measuredAmount(row.UnitKey.String, row.Amount, row.Modifier),
				DurationSeconds: postgres.Int4Pointer(row.DurationSeconds),
				Score:           row.Score.Float32,
			},
		})
	}
	result.NextPageToken = parameters.Page.NextToken(result.TotalSize)
	return result, nil
}

func (r *LogsRepository) ListContestLogs(ctx context.Context, parameters ContestLogsParameters) (*LogList, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	filters := parameters.Filters.query()
	rows, err := queries.New(executor).ListLogsForContest(ctx, queries.ListLogsForContestParams{
		UserID:         postgres.NullableUUID(parameters.UserID),
		LanguageCodes:  filters.languageCodes,
		ActivityIds:    filters.activityIDs,
		Tags:           filters.tags,
		StartFrom:      parameters.Page.Offset32(),
		PageSize:       int32(parameters.Page.Size()),
		IncludeDeleted: parameters.IncludeDeleted,
		ContestID:      postgres.UUID(parameters.ContestID),
	})
	if err != nil {
		return nil, fmt.Errorf("list logs: %w", err)
	}

	return contestLogList(rows, parameters.Page), nil
}

// ListUserContestLogs reads one user's logs in a contest. The plan PostgreSQL reuses for ListContestLogs, whose user
// filter is optional, reads the whole contest.
func (r *LogsRepository) ListUserContestLogs(
	ctx context.Context,
	userID uuid.UUID,
	parameters ContestLogsParameters,
) (*LogList, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	filters := parameters.Filters.query()
	userRows, err := queries.New(executor).ListUserLogsForContest(ctx, queries.ListUserLogsForContestParams{
		UserID:         postgres.UUID(userID),
		LanguageCodes:  filters.languageCodes,
		ActivityIds:    filters.activityIDs,
		Tags:           filters.tags,
		StartFrom:      parameters.Page.Offset32(),
		PageSize:       int32(parameters.Page.Size()),
		IncludeDeleted: parameters.IncludeDeleted,
		ContestID:      postgres.UUID(parameters.ContestID),
	})
	if err != nil {
		return nil, fmt.Errorf("list user contest logs: %w", err)
	}

	rows := make([]queries.ListLogsForContestRow, 0, len(userRows))
	for _, row := range userRows {
		rows = append(rows, queries.ListLogsForContestRow(row))
	}
	return contestLogList(rows, parameters.Page), nil
}

func contestLogList(rows []queries.ListLogsForContestRow, page paging.Page) *LogList {
	result := &LogList{Logs: make([]Log, 0, len(rows))}
	for _, row := range rows {
		result.TotalSize = int(row.TotalSize)
		if !row.ID.Valid {
			continue
		}
		result.Logs = append(result.Logs, Log{
			ID:              uuid.UUID(row.ID.Bytes),
			UserID:          uuid.UUID(row.UserID.Bytes),
			Description:     postgres.TextPointer(row.Description),
			LanguageCode:    row.LanguageCode.String,
			LanguageName:    row.LanguageName.String,
			Activity:        activities.Activity{ID: int32(row.ActivityID.Int16)},
			UnitName:        unitName(int32(row.ActivityID.Int16), row.UnitKey.String, row.LanguageCode.String),
			Tags:            row.Tags,
			CreatedAt:       row.CreatedAt.Time,
			Deleted:         row.DeletedAt.Valid,
			UserDisplayName: &row.UserDisplayName.String,
			Tracking: logscore.Tracking{
				Amount:          measuredAmount(row.UnitKey.String, row.Amount, row.Modifier),
				DurationSeconds: postgres.Int4Pointer(row.DurationSeconds),
				Score:           row.Score.Float32,
			},
		})
	}
	result.NextPageToken = page.NextToken(result.TotalSize)
	return result
}

func (r *LogsRepository) ListActiveUserLogsAfter(
	ctx context.Context,
	userID uuid.UUID,
	after *exportCursor,
	limit int32,
) ([]ExportedLog, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	parameters := queries.ListActiveLogsForUserAfterParams{
		UserID:    postgres.UUID(userID),
		BatchSize: limit,
	}
	if after != nil {
		parameters.AfterCreatedAt = postgres.Timestamp(after.createdAt)
		parameters.AfterID = postgres.UUID(after.id)
	}

	rows, err := queries.New(executor).ListActiveLogsForUserAfter(ctx, parameters)
	if err != nil {
		return nil, fmt.Errorf("list active logs for export: %w", err)
	}

	result := make([]ExportedLog, 0, len(rows))
	for _, row := range rows {
		log := ExportedLog{
			ID:              uuid.UUID(row.ID.Bytes),
			CreatedAt:       row.CreatedAt.Time,
			LanguageCode:    row.LanguageCode,
			LanguageName:    row.LanguageName,
			Activity:        activities.Activity{ID: int32(row.LogActivityID)},
			DurationSeconds: postgres.Int4Pointer(row.DurationSeconds),
			Score:           row.Score.Float32,
			Tags:            row.Tags,
			Description:     postgres.TextPointer(row.Description),
		}
		if row.Amount.Valid {
			log.Amount = &ExportedAmount{
				Value:    row.Amount.Float32,
				UnitName: unitName(int32(row.LogActivityID), row.UnitKey.String, row.LanguageCode),
			}
		}
		result = append(result, log)
	}
	return result, nil
}

func measuredAmount(unitKey string, amount, modifier pgtype.Float4) *logscore.Amount {
	if !amount.Valid || !modifier.Valid {
		return nil
	}
	return &logscore.Amount{UnitKey: unitKey, Value: amount.Float32, Modifier: modifier.Float32}
}

func appliedRules(ruleIDs []pgtype.UUID, rates []float32) []logscore.AppliedRule {
	var rules []logscore.AppliedRule
	for i, id := range ruleIDs {
		rules = append(rules, logscore.AppliedRule{RuleID: uuid.UUID(id.Bytes), Rate: rates[i]})
	}
	return rules
}

func (r *LogsRepository) CountAppLogsSince(ctx context.Context, appID uuid.UUID, since time.Time) (int, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return 0, err
	}

	count, err := queries.New(executor).CountAppLogsSince(ctx, queries.CountAppLogsSinceParams{
		AppID: postgres.UUID(appID),
		Since: postgres.Timestamp(since),
	})
	if err != nil {
		return 0, fmt.Errorf("count logs of app %s: %w", appID, err)
	}
	return int(count), nil
}
