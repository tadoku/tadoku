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

func (r *LogsRepository) ProfileSummary(
	ctx context.Context,
	userID uuid.UUID,
	year *int16,
	filters queryFilters,
) (*ContestProfileSummary, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	q := queries.New(executor)
	user := postgres.UUID(userID)
	period := postgres.NullableInt2(year)

	dayRows, err := q.ProfileSummaryDays(ctx, queries.ProfileSummaryDaysParams{
		UserID:        user,
		Year:          period,
		LanguageCodes: filters.languageCodes,
		ActivityIds:   filters.activityIDs,
		Tags:          filters.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("ProfileSummaryDays: %w", err)
	}
	days := make([]ContestDayScore, 0, len(dayRows))
	for _, row := range dayRows {
		days = append(days, ContestDayScore{
			Date:       row.Date.Time,
			ActivityID: int(row.ActivityID),
			Score:      row.Score,
			logCount:   int(row.LogCount),
		})
	}

	languageRows, err := q.ProfileSummaryLanguages(ctx, queries.ProfileSummaryLanguagesParams{
		UserID:      user,
		Year:        period,
		ActivityIds: filters.activityIDs,
		Tags:        filters.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("ProfileSummaryLanguages: %w", err)
	}
	languages := make([]Score, 0, len(languageRows))
	for _, row := range languageRows {
		languages = append(languages, Score{
			LanguageCode: row.LanguageCode,
			LanguageName: row.LanguageName,
			Score:        row.Score,
		})
	}

	activityRows, err := q.ProfileSummaryActivities(ctx, queries.ProfileSummaryActivitiesParams{
		UserID:        user,
		Year:          period,
		LanguageCodes: filters.languageCodes,
		Tags:          filters.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("ProfileSummaryActivities: %w", err)
	}
	activities := make([]ActivitySplitScore, 0, len(activityRows))
	for _, row := range activityRows {
		activities = append(activities, ActivitySplitScore{ActivityID: int(row.ActivityID), Score: row.TotalScore})
	}

	tagRows, err := q.ProfileSummaryTags(ctx, queries.ProfileSummaryTagsParams{
		UserID:        user,
		Year:          period,
		LanguageCodes: filters.languageCodes,
		ActivityIds:   filters.activityIDs,
	})
	if err != nil {
		return nil, fmt.Errorf("ProfileSummaryTags: %w", err)
	}
	tags := make([]TagScore, 0, len(tagRows))
	for _, row := range tagRows {
		tags = append(tags, TagScore{Tag: row.Tag, Score: row.TotalScore, LogCount: int(row.LogCount)})
	}

	return &ContestProfileSummary{
		Days:       days,
		Languages:  languages,
		Activities: activities,
		Tags:       tags,
	}, nil
}
