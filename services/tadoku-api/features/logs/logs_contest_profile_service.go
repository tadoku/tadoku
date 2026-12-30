package logs

import (
	"context"
	"math"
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
	Calendar []DayScore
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

	return &ProfileSummary{ContestProfileSummary: summary, Calendar: totals}, nil
}

// PeriodScores combines the chronological daily scores by activity in each UTC month or year.
func (summary *ProfileSummary) PeriodScores(yearly bool) []ContestDayScore {
	var scores []ContestDayScore
	positions := make(map[int]int)
	for _, day := range summary.Days {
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

	totals := make([]DayScore, 0, len(summary.Days))
	var total, bestScore float64
	for _, day := range summary.Days {
		summary.LogCount += day.logCount

		if len(totals) > 0 && totals[len(totals)-1].Date.Equal(day.Date) {
			continue
		}
		total += day.dailyTotal
		score := roundScore(day.dailyTotal)
		totals = append(totals, DayScore{Date: day.Date, Score: float32(score)})
		if summary.BestDay == nil || score > bestScore {
			bestScore = score
			summary.BestDay = &totals[len(totals)-1]
		}
	}

	summary.Score = float32(roundScore(total))
	summary.ActiveDays = len(totals)
	return totals, nil
}

// Match PostgreSQL's round(float8) at four decimal places for each completed total.
func roundScore(score float64) float64 {
	const scale = 10_000
	return math.RoundToEven(score*scale) / scale
}
