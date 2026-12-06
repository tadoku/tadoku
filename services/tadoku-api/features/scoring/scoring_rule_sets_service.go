package scoring

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contestwindow"
	domainlanguages "github.com/tadoku/tadoku/services/tadoku-api/domain/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

func (s *Service) ListPlatformRuleSets(ctx context.Context, includeDrafts bool) ([]RuleSet, error) {
	sets, err := s.repository.ListPlatformRuleSets(ctx)
	if err != nil {
		return nil, err
	}
	if err := s.hydrateRuleSets(ctx, sets); err != nil {
		return nil, err
	}
	active, err := s.repository.FindActivePlatformRuleSet(ctx)
	if err != nil {
		return nil, err
	}
	for i := range sets {
		sets[i].Active = sets[i].ID == active.ID
	}
	if includeDrafts {
		return sets, nil
	}
	published := make([]RuleSet, 0, len(sets))
	for _, set := range sets {
		if _, isPublished := set.Status.(Published); isPublished {
			published = append(published, set)
		}
	}
	return published, nil
}

func (s *Service) ListContestRuleSets(ctx context.Context, contestID uuid.UUID) ([]RuleSet, error) {
	sets, err := s.repository.ListContestRuleSets(ctx, contestID)
	if err != nil {
		return nil, err
	}
	if err := s.hydrateRuleSets(ctx, sets); err != nil {
		return nil, err
	}
	activeID, err := s.repository.FindContestActiveRuleSetID(ctx, contestID)
	if err != nil {
		return nil, err
	}
	if activeID != nil {
		for i := range sets {
			sets[i].Active = sets[i].ID == *activeID
		}
	}
	return sets, nil
}

func (s *Service) hydrateRuleSets(ctx context.Context, sets []RuleSet) error {
	for i := range sets {
		rules, err := s.repository.ListRules(ctx, sets[i].ID)
		if err != nil {
			return err
		}
		sets[i].Rules = rules
	}
	return nil
}

func (s *Service) validateContestDraftConfiguration(
	ctx context.Context,
	configuration ContestDraftConfiguration,
) error {
	var fallbackID uuid.UUID
	switch configuration := configuration.(type) {
	case Replace:
		return nil
	case Override:
		fallbackID = configuration.FallbackRuleSetID
	default:
		return errx.NewInternalError("invalid contest draft configuration")
	}

	fallback, err := s.repository.FindRuleSetByID(ctx, fallbackID)
	if err != nil {
		return err
	}
	_, isPlatform := fallback.Scope.(PlatformScope)
	_, isPublished := fallback.Status.(Published)
	if !isPlatform || !isPublished {
		return errx.NewInvalidInputError("fallback must be a published platform rule set")
	}

	return nil
}

func (s *Service) CreatePlatformDraft(
	ctx context.Context,
	rules []Rule,
	languages []domainlanguages.Language,
	at time.Time,
) (*RuleSet, error) {
	rules, err := normalizeDraftRules(rules, languages)
	if err != nil {
		return nil, err
	}

	return s.createDraft(ctx, RuleSet{
		Scope:     PlatformScope{},
		Rules:     rules,
		CreatedAt: at,
	})
}

func (s *Service) RequireContestScoringChangeable(contestStart, now time.Time) error {
	if contestwindow.Started(contestStart, now) {
		return errx.NewConflictError("contest scoring cannot change after the contest starts")
	}
	return nil
}

func (s *Service) CreateContestDraft(
	ctx context.Context,
	parameters ContestDraftParameters,
	languages []domainlanguages.Language,
	at time.Time,
) (*RuleSet, error) {
	if err := s.RequireContestScoringChangeable(parameters.ContestStart, at); err != nil {
		return nil, err
	}

	rules, err := normalizeDraftRules(parameters.Rules, languages)
	if err != nil {
		return nil, err
	}

	if err := s.validateContestDraftConfiguration(ctx, parameters.Configuration); err != nil {
		return nil, err
	}

	return s.createDraft(ctx, RuleSet{
		Scope: ContestScope{
			ContestID:     parameters.ContestID,
			Configuration: parameters.Configuration,
		},
		Rules:     rules,
		CreatedAt: at,
	})
}

func (s *Service) nextDraftVersion(ctx context.Context, scope Scope) (int32, error) {
	contest, isContest := scope.(ContestScope)
	if !isContest {
		return s.repository.NextPlatformDraftVersion(ctx)
	}
	return s.repository.NextContestDraftVersion(ctx, contest.ContestID)
}

func (s *Service) createDraft(ctx context.Context, draft RuleSet) (*RuleSet, error) {
	version, err := s.nextDraftVersion(ctx, draft.Scope)
	if err != nil {
		return nil, fmt.Errorf("allocate scoring rule set version: %w", err)
	}

	draft.ID = uuidx.New(ctx)
	draft.Version = version
	rules := draft.Rules
	draft.Rules = []Rule{}

	created, err := s.repository.CreateDraft(ctx, draft)
	if err != nil {
		return nil, err
	}
	created.Rules = make([]Rule, len(rules))
	for i, rule := range rules {
		rule.ID = uuidx.New(ctx)
		if err := s.repository.CreateRule(ctx, created.ID, rule); err != nil {
			return nil, err
		}
		created.Rules[i] = rule
	}

	return created, nil
}

func (s *Service) FindRuleSet(ctx context.Context, id uuid.UUID) (*RuleSet, error) {
	return s.repository.FindRuleSetByID(ctx, id)
}

func (s *Service) PublishRuleSet(ctx context.Context, ruleSet RuleSet, publishedAt time.Time) (*RuleSet, error) {
	if _, isDraft := ruleSet.Status.(Draft); !isDraft {
		return nil, ErrRuleSetNotDraft
	}

	published, err := s.repository.PublishRuleSet(ctx, ruleSet.ID, publishedAt)
	if err != nil {
		return nil, err
	}
	published.Rules, err = s.repository.ListRules(ctx, published.ID)
	return published, err
}

func (s *Service) ActivateRuleSet(ctx context.Context, ruleSet RuleSet, updatedAt time.Time) error {
	if _, isPublished := ruleSet.Status.(Published); !isPublished {
		return errx.NewConflictError("only published scoring rule sets can be activated")
	}

	contest, isContest := ruleSet.Scope.(ContestScope)
	if !isContest {
		return s.repository.ActivatePlatformRuleSet(ctx, ruleSet.ID)
	}
	return s.repository.ActivateContestRuleSet(ctx, contest.ContestID, ruleSet.ID, updatedAt)
}
