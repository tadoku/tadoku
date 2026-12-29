package logs

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

func (r *LogsRepository) YearlyActivity(ctx context.Context, userID uuid.UUID, year int16) ([]ActivityScore, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).YearlyActivityForUser(ctx, queries.YearlyActivityForUserParams{
		UserID: postgres.UUID(userID),
		Year:   year,
	})
	if err != nil {
		return nil, fmt.Errorf("YearlyActivity: %w", err)
	}

	result := make([]ActivityScore, 0, len(rows))
	for _, row := range rows {
		result = append(result, ActivityScore{
			Date:    row.Date.Time,
			Score:   row.Score,
			Updates: int(row.UpdateCount),
		})
	}

	return result, nil
}

func (r *LogsRepository) YearlyScores(ctx context.Context, userID uuid.UUID, year int16) ([]Score, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).FetchScoresForProfile(ctx, queries.FetchScoresForProfileParams{
		UserID: postgres.UUID(userID),
		Year:   year,
	})
	if err != nil {
		return nil, fmt.Errorf("YearlyScores: %w", err)
	}

	result := make([]Score, 0, len(rows))
	for _, row := range rows {
		result = append(result, Score{
			LanguageCode: row.LanguageCode,
			LanguageName: row.LanguageName,
			Score:        row.Score,
		})
	}

	return result, nil
}

func (r *LogsRepository) YearlyActivitySplit(ctx context.Context, userID uuid.UUID, year int16) ([]ActivitySplitScore, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).YearlyActivitySplitForUser(ctx, queries.YearlyActivitySplitForUserParams{
		UserID: postgres.UUID(userID),
		Year:   year,
	})
	if err != nil {
		return nil, fmt.Errorf("YearlyActivitySplit: %w", err)
	}

	result := make([]ActivitySplitScore, 0, len(rows))
	for _, row := range rows {
		result = append(result, ActivitySplitScore{
			ActivityID: int(row.LogActivityID),
			Score:      row.Score,
		})
	}

	return result, nil
}

func (r *LogsRepository) ContestScores(ctx context.Context, userID, contestID uuid.UUID) ([]Score, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).FetchScoresForContestProfile(ctx, queries.FetchScoresForContestProfileParams{
		UserID:    postgres.UUID(userID),
		ContestID: postgres.UUID(contestID),
	})
	if err != nil {
		return nil, fmt.Errorf("ContestScores: %w", err)
	}

	result := make([]Score, 0, len(rows))
	for _, row := range rows {
		result = append(result, Score{
			LanguageCode: row.LanguageCode,
			Score:        row.Score,
		})
	}
	return result, nil
}

func (r *LogsRepository) ContestActivity(ctx context.Context, userID, contestID uuid.UUID) ([]ContestActivity, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ActivityPerLanguageForContestProfile(ctx, queries.ActivityPerLanguageForContestProfileParams{
		UserID:    postgres.UUID(userID),
		ContestID: postgres.UUID(contestID),
	})
	if err != nil {
		return nil, fmt.Errorf("ContestActivity: %w", err)
	}

	result := make([]ContestActivity, 0, len(rows))
	for _, row := range rows {
		result = append(result, ContestActivity{
			Date:         row.Date.Time,
			LanguageCode: row.LanguageCode,
			Score:        row.Score,
		})
	}
	return result, nil
}

func (r *LogsRepository) ProfileDays(
	ctx context.Context,
	userID uuid.UUID,
	year *int16,
	filters queryFilters,
) ([]ContestDayScore, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ProfileSummaryDays(ctx, queries.ProfileSummaryDaysParams{
		Year:          postgres.NullableInt2(year),
		UserID:        postgres.UUID(userID),
		LanguageCodes: filters.languageCodes,
		ActivityIds:   filters.activityIDs,
		Tags:          filters.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("ProfileDays: %w", err)
	}

	result := make([]ContestDayScore, 0, len(rows))
	for _, row := range rows {
		result = append(result, ContestDayScore{
			Date:       row.Date.Time,
			ActivityID: int(row.ActivityID),
			Score:      float32(row.ScoreUnits / scoreUnitsPerPoint),
			scoreUnits: row.ScoreUnits,
			logCount:   int(row.LogCount),
		})
	}
	return result, nil
}

func (r *LogsRepository) ProfileLanguages(
	ctx context.Context,
	userID uuid.UUID,
	year *int16,
	filters queryFilters,
) ([]Score, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ProfileSummaryLanguages(ctx, queries.ProfileSummaryLanguagesParams{
		Year:        postgres.NullableInt2(year),
		UserID:      postgres.UUID(userID),
		ActivityIds: filters.activityIDs,
		Tags:        filters.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("ProfileLanguages: %w", err)
	}

	result := make([]Score, 0, len(rows))
	for _, row := range rows {
		result = append(result, Score{
			LanguageCode: row.LanguageCode,
			LanguageName: row.LanguageName,
			Score:        row.Score,
		})
	}
	return result, nil
}

func (r *LogsRepository) ProfileActivities(
	ctx context.Context,
	userID uuid.UUID,
	year *int16,
	filters queryFilters,
) ([]ActivitySplitScore, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ProfileSummaryActivities(ctx, queries.ProfileSummaryActivitiesParams{
		Year:          postgres.NullableInt2(year),
		UserID:        postgres.UUID(userID),
		LanguageCodes: filters.languageCodes,
		Tags:          filters.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("ProfileActivities: %w", err)
	}

	result := make([]ActivitySplitScore, 0, len(rows))
	for _, row := range rows {
		result = append(result, ActivitySplitScore{
			ActivityID: int(row.ActivityID),
			Score:      row.TotalScore,
		})
	}
	return result, nil
}

func (r *LogsRepository) ProfileTags(
	ctx context.Context,
	userID uuid.UUID,
	year *int16,
	filters queryFilters,
) ([]TagScore, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ProfileSummaryTags(ctx, queries.ProfileSummaryTagsParams{
		Year:          postgres.NullableInt2(year),
		UserID:        postgres.UUID(userID),
		LanguageCodes: filters.languageCodes,
		ActivityIds:   filters.activityIDs,
	})
	if err != nil {
		return nil, fmt.Errorf("ProfileTags: %w", err)
	}

	result := make([]TagScore, 0, len(rows))
	for _, row := range rows {
		result = append(result, TagScore{
			Tag:      row.Tag,
			Score:    row.TotalScore,
			LogCount: int(row.LogCount),
		})
	}
	return result, nil
}
