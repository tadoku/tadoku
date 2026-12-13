package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/logs"
)

func (a *Application) YearlyActivity(ctx context.Context, userID uuid.UUID, year int) (*logs.YearlyActivity, error) {
	return a.logs.YearlyActivity(ctx, userID, year)
}

func (a *Application) YearlyScores(ctx context.Context, userID uuid.UUID, year int) (*logs.YearlyScores, error) {
	return a.logs.YearlyScores(ctx, userID, year)
}

func (a *Application) YearlyActivitySplit(ctx context.Context, userID uuid.UUID, year int) ([]logs.ActivitySplitScore, error) {
	return a.logs.YearlyActivitySplit(ctx, userID, year)
}

type ContestProfileSummary = logs.ContestProfileSummary
type ProfilePeriod = logs.ContestDayScore

type ProfileSummary struct {
	*logs.ContestProfileSummary
	Calendar      []logs.DayScore
	Months, Years []ProfilePeriod
}

func (a *Application) ProfileSummary(
	ctx context.Context,
	userID uuid.UUID,
	year *int,
	filters LogFilters,
) (*ProfileSummary, error) {
	summary, err := a.logs.ProfileSummary(ctx, userID, year, filters)
	if err != nil {
		return nil, err
	}

	result := &ProfileSummary{ContestProfileSummary: summary.ContestProfileSummary}
	if year != nil {
		result.Calendar = summary.Calendar
	} else {
		result.Months = summary.PeriodScores(false)
		result.Years = summary.PeriodScores(true)
	}
	return result, nil
}
