package api

import (
	"context"
	"slices"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/logs"
)

type ContestProfileScores struct {
	Registration *ContestRegistration
	Scores       []logs.Score
	OverallScore float32
}

func (a *Application) ContestProfileScores(ctx context.Context, userID, contestID uuid.UUID) (*ContestProfileScores, error) {
	registration, err := a.contests.FindRegistrationWithContest(ctx, userID, contestID)
	if err != nil {
		return nil, err
	}

	codes := slices.Clone(registration.LanguageCodes)
	for _, language := range registration.Contest.AllowedLanguages {
		codes = append(codes, language.Code)
	}
	names, err := a.languages.LanguageNames(ctx, codes)
	if err != nil {
		return nil, err
	}
	registration.NameLanguages(names)

	scores, err := a.logs.ContestScores(ctx, userID, contestID)
	if err != nil {
		return nil, err
	}

	result := &ContestProfileScores{
		Registration: registration,
		Scores:       scores,
	}
	for _, score := range scores {
		result.OverallScore += score.Score
	}
	return result, nil
}

func (a *Application) ContestProfileActivity(ctx context.Context, userID, contestID uuid.UUID) ([]logs.ContestActivity, error) {
	return a.logs.ContestActivity(ctx, userID, contestID)
}

func (a *Application) ContestProfileSummary(
	ctx context.Context,
	userID, contestID uuid.UUID,
	filters LogFilters,
) (*logs.ContestProfileSummary, error) {
	return a.logs.ContestProfileSummary(ctx, userID, contestID, filters)
}
