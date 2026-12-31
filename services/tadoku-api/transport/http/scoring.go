package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func scorePreviewTags(items []*string) ([]string, error) {
	if items == nil {
		return nil, errx.NewInvalidInputError("tags must be an array")
	}
	tags := make([]string, len(items))
	for i, item := range items {
		if item == nil {
			return nil, errx.NewInvalidInputError("tags must contain only strings")
		}
		tags[i] = *item
	}
	return tags, nil
}

func (s *server) ImmersionScorePreview(ctx context.Context, request openapi.ImmersionScorePreviewRequestObject) (openapi.ImmersionScorePreviewResponseObject, error) {
	body := request.Body
	tags, err := scorePreviewTags(body.Tags)
	if err != nil {
		return nil, err
	}

	parameters := api.ScorePreviewParameters{
		UnitKey:         body.UnitKey,
		ActivityID:      body.ActivityId,
		LanguageCode:    body.LanguageCode,
		Amount:          body.Amount,
		DurationSeconds: body.DurationSeconds,
		Tags:            tags,
	}
	if body.RegistrationIds != nil {
		parameters.RegistrationIDs = *body.RegistrationIds
	}

	result, err := s.application.PreviewScore(ctx, parameters)
	if err != nil {
		s.logOperationError(ctx, "preview score", err)
		return nil, err
	}
	return openapi.ImmersionScorePreview200JSONResponse(scorePreviewResponse(result)), nil
}

func (s *server) ImmersionScoringRuleSetListPlatform(ctx context.Context, _ openapi.ImmersionScoringRuleSetListPlatformRequestObject) (openapi.ImmersionScoringRuleSetListPlatformResponseObject, error) {
	sets, err := s.application.ListPlatformScoringRuleSets(ctx)
	if err != nil {
		s.logOperationError(ctx, "list platform scoring rule sets", err)
		return nil, err
	}
	return openapi.ImmersionScoringRuleSetListPlatform200JSONResponse(scoringRuleSetsResponse(sets)), nil
}

func (s *server) ImmersionScoringRuleSetListContest(ctx context.Context, request openapi.ImmersionScoringRuleSetListContestRequestObject) (openapi.ImmersionScoringRuleSetListContestResponseObject, error) {
	sets, err := s.application.ListContestScoringRuleSets(ctx, request.Id)
	if err != nil {
		s.logOperationError(ctx, "list contest scoring rule sets", err)
		return nil, err
	}
	return openapi.ImmersionScoringRuleSetListContest200JSONResponse(scoringRuleSetsResponse(sets)), nil
}

func (s *server) ImmersionScoringRuleSetCreatePlatform(ctx context.Context, request openapi.ImmersionScoringRuleSetCreatePlatformRequestObject) (openapi.ImmersionScoringRuleSetCreatePlatformResponseObject, error) {
	created, err := s.application.CreatePlatformScoringRuleSetDraft(ctx, api.PlatformScoringRuleSetDraftParameters{
		Rules: scoringRules(request.Body.Rules),
	})
	if err != nil {
		s.logOperationError(ctx, "create platform scoring rule set", err)
		return nil, err
	}
	return openapi.ImmersionScoringRuleSetCreatePlatform200JSONResponse(scoringRuleSetResponse(*created)), nil
}

func (s *server) ImmersionScoringRuleSetCreateContest(ctx context.Context, request openapi.ImmersionScoringRuleSetCreateContestRequestObject) (openapi.ImmersionScoringRuleSetCreateContestResponseObject, error) {
	parameters := api.ContestScoringRuleSetDraftParameters{
		FallbackRuleSetID: request.Body.FallbackRuleSetId,
		Rules:             scoringRules(request.Body.Rules),
	}
	if request.Body.Mode != nil {
		parameters.Mode = string(*request.Body.Mode)
	}

	created, err := s.application.CreateContestScoringRuleSetDraft(ctx, request.Id, parameters)
	if err != nil {
		s.logOperationError(ctx, "create contest scoring rule set", err)
		return nil, err
	}
	return openapi.ImmersionScoringRuleSetCreateContest200JSONResponse(scoringRuleSetResponse(*created)), nil
}

func (s *server) ImmersionScoringRuleSetPublish(ctx context.Context, request openapi.ImmersionScoringRuleSetPublishRequestObject) (openapi.ImmersionScoringRuleSetPublishResponseObject, error) {
	published, err := s.application.PublishScoringRuleSet(ctx, request.Id)
	if err != nil {
		s.logOperationError(ctx, "publish scoring rule set", err)
		return nil, err
	}
	return openapi.ImmersionScoringRuleSetPublish200JSONResponse(scoringRuleSetResponse(*published)), nil
}

func (s *server) ImmersionScoringRuleSetActivate(ctx context.Context, request openapi.ImmersionScoringRuleSetActivateRequestObject) (openapi.ImmersionScoringRuleSetActivateResponseObject, error) {
	if err := s.application.ActivateScoringRuleSet(ctx, request.Id); err != nil {
		s.logOperationError(ctx, "activate scoring rule set", err)
		return nil, err
	}
	return openapi.ImmersionScoringRuleSetActivate204Response{}, nil
}

func scoringRules(rules []openapi.ImmersionScoringRule) []api.ScoringRule {
	result := make([]api.ScoringRule, len(rules))
	for i, rule := range rules {
		result[i] = api.ScoringRule{
			Priority:     rule.Priority,
			Stackable:    rule.Stackable,
			ActivityID:   rule.ActivityId,
			UnitKey:      scoringString(rule.UnitKey),
			LanguageCode: scoringString(rule.LanguageCode),
			Tag:          scoringString(rule.Tag),
			Source:       api.ScoringSource(rule.ScoreSource),
			Rate:         rule.Rate,
		}
	}

	return result
}

func scorePreviewResponse(result *api.ScorePreview) openapi.ImmersionScorePreview {
	response := openapi.ImmersionScorePreview{
		Platform: scoreEstimateResponse(result.Platform),
		Contests: make([]openapi.ImmersionContestScoreEstimate, len(result.Contests)),
	}
	for i, contest := range result.Contests {
		response.Contests[i] = openapi.ImmersionContestScoreEstimate{
			RegistrationId: contest.RegistrationID,
			ContestId:      contest.ContestID,
			Estimate:       scoreEstimateResponse(contest.Estimate),
		}
	}
	return response
}

func scoreEstimateResponse(estimate api.ScoreEstimate) openapi.ImmersionScoreEstimate {
	rules := make([]openapi.ImmersionAppliedScoringRule, len(estimate.Rules))
	for i, rule := range estimate.Rules {
		rules[i] = openapi.ImmersionAppliedScoringRule{
			RuleId: rule.RuleID,
			Rate:   rule.Rate,
		}
	}
	return openapi.ImmersionScoreEstimate{
		Score:     estimate.Score,
		Source:    openapi.ImmersionScoreEstimateSource(estimate.Source),
		RuleSetId: estimate.RuleSetID,
		Rules:     rules,
	}
}

func scoringRuleSetsResponse(sets []api.ScoringRuleSet) openapi.ImmersionScoringRuleSets {
	response := openapi.ImmersionScoringRuleSets{
		RuleSets: make([]openapi.ImmersionScoringRuleSet, len(sets)),
	}
	for i, set := range sets {
		rules := make([]openapi.ImmersionScoringRule, len(set.Rules))
		for j, rule := range set.Rules {
			rules[j] = openapi.ImmersionScoringRule{
				Id:           &rule.ID,
				Priority:     rule.Priority,
				Stackable:    rule.Stackable,
				ActivityId:   rule.ActivityID,
				UnitKey:      optionalScoringString(rule.UnitKey),
				LanguageCode: optionalScoringString(rule.LanguageCode),
				Tag:          optionalScoringString(rule.Tag),
				ScoreSource:  openapi.ImmersionScoringRuleScoreSource(rule.Source),
				Rate:         rule.Rate,
			}
		}
		response.RuleSets[i] = openapi.ImmersionScoringRuleSet{
			Id:        set.ID,
			Scope:     openapi.Platform,
			Version:   set.Version,
			Status:    openapi.Draft,
			Active:    set.Active,
			Rules:     rules,
			CreatedAt: set.CreatedAt,
		}
		if contest, isContest := set.Scope.(api.ScoringContestScope); isContest {
			mode := openapi.ImmersionScoringRuleSetModeReplace
			if override, isOverride := contest.Configuration.(api.ScoringOverride); isOverride {
				mode = openapi.ImmersionScoringRuleSetModeOverride
				response.RuleSets[i].FallbackRuleSetId = &override.FallbackRuleSetID
			}
			response.RuleSets[i].Scope = openapi.Contest
			response.RuleSets[i].ContestId = &contest.ContestID
			response.RuleSets[i].Mode = &mode
		}
		if published, isPublished := set.Status.(api.ScoringPublished); isPublished {
			response.RuleSets[i].Status = openapi.Published
			response.RuleSets[i].PublishedAt = &published.At
		}
	}
	return response
}

func scoringRuleSetResponse(set api.ScoringRuleSet) openapi.ImmersionScoringRuleSet {
	return scoringRuleSetsResponse([]api.ScoringRuleSet{set}).RuleSets[0]
}

func optionalScoringString(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

func scoringString(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}
