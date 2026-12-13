package logs

import (
	"context"

	"github.com/google/uuid"
)

func (s *Service) ContestProfileSummary(
	ctx context.Context,
	userID, contestID uuid.UUID,
	filters Filters,
) (*ContestProfileSummary, error) {
	if err := filters.Validate(); err != nil {
		return nil, err
	}
	query := filters.query()

	days, err := s.logs.ContestProfileDays(ctx, userID, contestID, query)
	if err != nil {
		return nil, err
	}
	languages, err := s.logs.ContestProfileLanguages(ctx, userID, contestID, query)
	if err != nil {
		return nil, err
	}
	activityScores, err := s.logs.ContestProfileActivities(ctx, userID, contestID, query)
	if err != nil {
		return nil, err
	}
	tags, err := s.logs.ContestProfileTags(ctx, userID, contestID, query)
	if err != nil {
		return nil, err
	}

	return completeSummary(&ContestProfileSummary{
		Days:       days,
		Languages:  languages,
		Activities: activityScores,
		Tags:       tags,
	})
}

func (s *Service) ProfileSummary(
	ctx context.Context,
	userID uuid.UUID,
	year *int,
	filters Filters,
) (*ContestProfileSummary, error) {
	var calendarYear *int16
	if year != nil {
		if err := validateYear(*year); err != nil {
			return nil, err
		}
		value := int16(*year)
		calendarYear = &value
	}
	if err := filters.Validate(); err != nil {
		return nil, err
	}

	query := filters.query()

	days, err := s.logs.ProfileDays(ctx, userID, calendarYear, query)
	if err != nil {
		return nil, err
	}
	languages, err := s.logs.ProfileLanguages(ctx, userID, calendarYear, query)
	if err != nil {
		return nil, err
	}
	activityScores, err := s.logs.ProfileActivities(ctx, userID, calendarYear, query)
	if err != nil {
		return nil, err
	}
	tags, err := s.logs.ProfileTags(ctx, userID, calendarYear, query)
	if err != nil {
		return nil, err
	}

	return completeSummary(&ContestProfileSummary{
		Days:       days,
		Languages:  languages,
		Activities: activityScores,
		Tags:       tags,
	})
}

// completeSummary expects days ordered by date.
func completeSummary(summary *ContestProfileSummary) (*ContestProfileSummary, error) {
	for i := range summary.Activities {
		activity, err := findActivity(int32(summary.Activities[i].ActivityID))
		if err != nil {
			return nil, err
		}
		summary.Activities[i].ActivityName = activity.Name
	}

	totals := []DayScore{}
	for _, day := range summary.Days {
		summary.Score += day.Score
		summary.LogCount += day.logCount

		last := len(totals) - 1
		if last < 0 || !totals[last].Date.Equal(day.Date) {
			totals = append(totals, DayScore{Date: day.Date})
			last++
		}
		totals[last].Score += day.Score
	}

	summary.ActiveDays = len(totals)
	for i := range totals {
		if summary.BestDay == nil || totals[i].Score > summary.BestDay.Score {
			summary.BestDay = &totals[i]
		}
	}
	return summary, nil
}
