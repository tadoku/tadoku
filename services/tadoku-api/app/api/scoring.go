package api

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/scoring"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type ScorePreviewParameters struct {
	RegistrationIDs []uuid.UUID
	UnitKey         *string
	ActivityID      int32
	LanguageCode    string
	Amount          *float32
	DurationSeconds *int32
	Tags            []string
}

type ScorePreview = scoring.Preview
type ScoreEstimate = scoring.Estimate
type ScoringRuleSet = scoring.RuleSet
type ScoringContestScope = scoring.ContestScope
type ScoringOverride = scoring.Override
type ScoringPublished = scoring.Published
type ScoringRule = scoring.Rule
type ScoringSource = scoring.Source

type PlatformScoringRuleSetDraftParameters struct {
	Rules []ScoringRule
}

type ContestScoringRuleSetDraftParameters struct {
	Mode              string
	FallbackRuleSetID *uuid.UUID
	Rules             []ScoringRule
}

func (a *Application) PreviewScore(ctx context.Context, parameters ScorePreviewParameters) (*ScorePreview, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}
	userID, err := identity.RequireActorID(ctx)
	if err != nil {
		return nil, err
	}

	featureParameters := scoring.PreviewParameters{
		UnitKey:         parameters.UnitKey,
		ActivityID:      parameters.ActivityID,
		LanguageCode:    parameters.LanguageCode,
		Amount:          parameters.Amount,
		DurationSeconds: parameters.DurationSeconds,
		Tags:            parameters.Tags,
		Contests:        make([]scoring.PreviewContest, 0, len(parameters.RegistrationIDs)),
	}
	if err := scoring.ValidatePreview(featureParameters); err != nil {
		return nil, err
	}
	if err := a.languages.RequireExistingLanguages(ctx, []string{parameters.LanguageCode}); err != nil {
		return nil, err
	}

	if len(parameters.RegistrationIDs) == 0 {
		return a.scoring.Preview(ctx, featureParameters)
	}

	selected, err := a.contests.SelectRegistrationsForScoring(
		ctx,
		userID,
		timex.Now(ctx),
		parameters.RegistrationIDs,
		parameters.LanguageCode,
		parameters.ActivityID,
	)
	if err != nil {
		return nil, err
	}

	for _, registration := range selected {
		featureParameters.Contests = append(featureParameters.Contests, scoring.PreviewContest{
			RegistrationID: registration.RegistrationID,
			ContestID:      registration.ContestID,
		})
	}

	return a.scoring.Preview(ctx, featureParameters)
}

func (a *Application) ListPlatformScoringRuleSets(ctx context.Context) ([]ScoringRuleSet, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}
	return a.scoring.ListPlatformRuleSets(ctx, a.roles.IsAdminOrFalse(ctx))
}

func (a *Application) ListContestScoringRuleSets(ctx context.Context, contestID uuid.UUID) ([]ScoringRuleSet, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}

	contest, err := a.contests.FindContestByID(ctx, contestID, false)
	if err != nil {
		return nil, err
	}
	if err := a.requireOwnerOrAdmin(ctx, contest.OwnerUserID); err != nil {
		return nil, err
	}
	return a.scoring.ListContestRuleSets(ctx, contestID)
}

func (a *Application) CreatePlatformScoringRuleSetDraft(ctx context.Context, parameters PlatformScoringRuleSetDraftParameters) (*ScoringRuleSet, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	languages, err := a.languages.ListLanguages(ctx)
	if err != nil {
		return nil, err
	}

	var created *ScoringRuleSet
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		var createErr error
		created, createErr = a.scoring.CreatePlatformDraft(ctx, parameters.Rules, languages, timex.Now(ctx))
		return createErr
	})

	return created, err
}

func (a *Application) CreateContestScoringRuleSetDraft(ctx context.Context, contestID uuid.UUID, parameters ContestScoringRuleSetDraftParameters) (*ScoringRuleSet, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}

	contest, err := a.contests.FindContestByID(ctx, contestID, false)
	if err != nil {
		return nil, err
	}
	if err := a.requireOwnerOrAdmin(ctx, contest.OwnerUserID); err != nil {
		return nil, err
	}

	configuration, err := scoring.NewContestDraftConfiguration(parameters.Mode, parameters.FallbackRuleSetID)
	if err != nil {
		return nil, err
	}

	languages, err := a.languages.ListLanguages(ctx)
	if err != nil {
		return nil, err
	}

	draft := scoring.ContestDraftParameters{
		ContestID:     contestID,
		ContestStart:  contest.ContestStart,
		Configuration: configuration,
		Rules:         parameters.Rules,
	}

	var created *ScoringRuleSet
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		var createErr error
		created, createErr = a.scoring.CreateContestDraft(ctx, draft, languages, timex.Now(ctx))
		return createErr
	})

	return created, err
}

func (a *Application) PublishScoringRuleSet(ctx context.Context, id uuid.UUID) (*ScoringRuleSet, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}

	ruleSet, err := a.scoring.FindRuleSet(ctx, id)
	if err != nil {
		return nil, err
	}
	at := timex.Now(ctx)
	if err := a.authorizeScoringRuleSetChange(ctx, *ruleSet, at); err != nil {
		return nil, err
	}

	var published *ScoringRuleSet
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		published, err = a.scoring.PublishRuleSet(ctx, *ruleSet, at)
		return err
	})
	return published, err
}

func (a *Application) ActivateScoringRuleSet(ctx context.Context, id uuid.UUID) error {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return err
	}

	ruleSet, err := a.scoring.FindRuleSet(ctx, id)
	if err != nil {
		return err
	}
	at := timex.Now(ctx)
	if err := a.authorizeScoringRuleSetChange(ctx, *ruleSet, at); err != nil {
		return err
	}

	return a.scoring.ActivateRuleSet(ctx, *ruleSet, at)
}

func (a *Application) authorizeScoringRuleSetChange(ctx context.Context, ruleSet ScoringRuleSet, at time.Time) error {
	switch scope := ruleSet.Scope.(type) {
	case scoring.ContestScope:
		contest, err := a.contests.FindContestByID(ctx, scope.ContestID, false)
		if err != nil {
			return err
		}
		if err := a.requireOwnerOrAdmin(ctx, contest.OwnerUserID); err != nil {
			return err
		}
		return a.scoring.RequireContestScoringChangeable(contest.ContestStart, at)
	default:
		return a.roles.RequireAdmin(ctx)
	}
}
