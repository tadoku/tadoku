package logs

import (
	"context"
	"time"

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

	summary := &ContestProfileSummary{
		Days:       days,
		Languages:  languages,
		Activities: activityScores,
		Tags:       tags,
	}
	_, err = completeSummary(summary)
	return summary, err
}

type ProfileSummary struct {
	*ContestProfileSummary
	Calendar      []DayScore
	Months, Years []ContestDayScore
}

func (s *Service) ProfileSummary(
	ctx context.Context,
	userID uuid.UUID,
	year *int,
	filters Filters,
) (*ProfileSummary, error) {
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

	summary := &ContestProfileSummary{
		Days:       days,
		Languages:  languages,
		Activities: activityScores,
		Tags:       tags,
	}
	totals, err := completeSummary(summary)
	if err != nil {
		return nil, err
	}

	result := &ProfileSummary{ContestProfileSummary: summary}
	if year != nil {
		result.Calendar = totals
	} else {
		result.Months = periodScores(days, false)
		result.Years = periodScores(days, true)
	}
	summary.Days = nil
	return result, nil
}

// Input is chronological. Keep the first occurrence of each activity in a period as its output position.
func periodScores(days []ContestDayScore, yearly bool) []ContestDayScore {
	var scores []ContestDayScore
	positions := make(map[int]int)
	for _, day := range days {
		year, month, _ := day.Date.Date()
		if yearly {
			month = time.January
		}
		start := time.Date(year, month, 1, 0, 0, 0, 0, time.UTC)
		if len(scores) == 0 || !scores[len(scores)-1].Date.Equal(start) {
			clear(positions)
		}
		index, exists := positions[day.ActivityID]
		if !exists {
			index = len(scores)
			positions[day.ActivityID] = index
			scores = append(scores, ContestDayScore{Date: start, ActivityID: day.ActivityID})
		}
		scores[index].Score += day.Score
	}
	return scores
}

// completeSummary expects days ordered by date.
func completeSummary(summary *ContestProfileSummary) ([]DayScore, error) {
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
	return totals, nil
}
