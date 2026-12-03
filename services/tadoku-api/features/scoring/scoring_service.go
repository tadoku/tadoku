package scoring

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/observability"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

type Service struct {
	repository        *ScoringRepository
	logScoringEnabled bool
	observer          *observability.ScoringObserver
}

func NewService(repository *ScoringRepository, logScoringEnabled bool, observer *observability.ScoringObserver) *Service {
	return &Service{repository: repository, logScoringEnabled: logScoringEnabled, observer: observer}
}

type LogOperation string

const (
	LogCreate LogOperation = "create"
	LogUpdate LogOperation = "update"
)

func (s *Service) ScoreLog(
	ctx context.Context,
	operation LogOperation,
	input logscore.Input,
	targets []logscore.Target,
) (logscore.Result, error) {
	input, err := s.NormalizeLogInput(input)
	if err != nil {
		return logscore.Result{}, err
	}

	tags := input.Tags
	parameters := PreviewParameters{
		UnitKey:         input.UnitKey,
		ActivityID:      input.ActivityID,
		LanguageCode:    input.LanguageCode,
		Amount:          input.Amount,
		DurationSeconds: input.DurationSeconds,
		Tags:            tags,
	}
	unit, err := resolveUnit(parameters)
	if err != nil {
		return logscore.Result{}, err
	}
	base := legacyTracking(parameters, unit)

	official := make([]bool, 0, len(targets))
	for _, target := range targets {
		official = append(official, target.Official)
	}
	result := logscore.Result{
		ActivityID:       input.ActivityID,
		LanguageCode:     input.LanguageCode,
		Tags:             tags,
		Tracking:         base,
		EligibleOfficial: logscore.EligibleOfficial(official),
	}

	platform, matched, scoringErr := s.ScorePlatform(ctx, parameters)
	mode := "shadow"
	if s.logScoringEnabled {
		mode = "authoritative"
	}
	comparison := observability.ScoringComparison{
		Operation:    string(operation),
		Mode:         mode,
		ActivityID:   input.ActivityID,
		LanguageCode: input.LanguageCode,
		LegacyScore:  base.Score,
		Matched:      matched,
	}
	if base.Amount != nil {
		comparison.UnitKey = base.Amount.UnitKey
		comparison.ScoreSource = "amount"
	} else {
		comparison.ScoreSource = "duration_minutes"
	}
	if scoringErr != nil {
		comparison.ErrorType = scoringErrorType(scoringErr)
	} else {
		comparison.EngineScore = &platform.Score
		comparison.RuleSetID = platform.RuleSetID
		for _, rule := range platform.Rules {
			comparison.AppliedRuleIDs = append(comparison.AppliedRuleIDs, rule.RuleID)
		}
	}
	s.observer.Observe(ctx, comparison)
	if scoringErr != nil && s.logScoringEnabled {
		return logscore.Result{}, scoringErr
	}
	if !s.logScoringEnabled {
		for _, target := range targets {
			result.ContestTrackings = append(result.ContestTrackings, logscore.ContestTracking{
				RegistrationID: target.RegistrationID,
				ContestID:      target.ContestID,
				Tracking:       base,
			})
		}
		return result, nil
	}

	result.Tracking = trackingFromEstimate(base, platform)
	for _, target := range targets {
		estimate, err := s.ScoreContest(ctx, parameters, target.ContestID, platform)
		if err != nil {
			return logscore.Result{}, err
		}
		result.ContestTrackings = append(result.ContestTrackings, logscore.ContestTracking{
			RegistrationID: target.RegistrationID,
			ContestID:      target.ContestID,
			Tracking:       trackingFromEstimate(result.Tracking, estimate),
		})
	}
	return result, nil
}

func (s *Service) NormalizeLogInput(input logscore.Input) (logscore.Input, error) {
	if input.ActivityID == 0 {
		return logscore.Input{}, errx.NewInvalidInputError("activity_id is required")
	}
	if input.LanguageCode == "" {
		return logscore.Input{}, errx.NewInvalidInputError("language_code is required")
	}
	length := utf8.RuneCountInString(input.LanguageCode)
	if length < 1 || length > 10 {
		return logscore.Input{}, errx.NewInvalidInputError("language_code must be 1 to 10 characters")
	}
	tags, err := normalizeTags(input.Tags)
	if err != nil {
		return logscore.Input{}, err
	}
	if !utf8.ValidString(input.LanguageCode) || strings.ContainsRune(input.LanguageCode, 0) {
		return logscore.Input{}, errx.NewInvalidInputError(
			"language_code must be valid UTF-8 without a NUL character",
		)
	}
	for _, tag := range tags {
		if !utf8.ValidString(tag) || strings.ContainsRune(tag, 0) {
			return logscore.Input{}, errx.NewInvalidInputError(
				"tag must be valid UTF-8 without a NUL character",
			)
		}
	}
	input.Tags = tags
	return input, nil
}

func legacyTracking(parameters PreviewParameters, unit *activities.Unit) logscore.Tracking {
	tracking := logscore.Tracking{DurationSeconds: parameters.DurationSeconds}
	if unit == nil {
		rate, _ := activities.LegacyDurationScorePerMinute(parameters.ActivityID)
		tracking.Score = float32(*parameters.DurationSeconds) / 60 * rate
		return tracking
	}

	tracking.Amount = &logscore.Amount{
		UnitKey:  unit.Key,
		Value:    *parameters.Amount,
		Modifier: unit.Modifier,
	}
	tracking.Score = tracking.Amount.Value * unit.Modifier
	return tracking
}

func scoringErrorType(err error) string {
	if errors.Is(err, ErrRuleSetNotFound) {
		return "scoring_rule_set_not_found"
	}
	switch errx.KindOf(err) {
	case errx.InvalidInput:
		return "invalid_scoring_input"
	case errx.Internal:
		return "invalid_scoring_rule_set"
	default:
		return "evaluation_failed"
	}
}

func trackingFromEstimate(base logscore.Tracking, estimate Estimate) logscore.Tracking {
	base.Score = estimate.Score
	base.RuleSetID = estimate.RuleSetID
	base.Source = string(estimate.Source)
	base.Rules = estimate.Rules
	return base
}

func (s *Service) ScoreLogAttachments(ctx context.Context, log logscore.Input, base logscore.Tracking, targets []logscore.Target) ([]logscore.ContestTracking, error) {
	attachments := make([]logscore.ContestTracking, 0, len(targets))
	for _, target := range targets {
		tracking := base
		if s.logScoringEnabled {
			input := scoringInput{
				activityID:      log.ActivityID,
				languageCode:    log.LanguageCode,
				tags:            log.Tags,
				durationSeconds: base.DurationSeconds,
			}
			if base.Amount != nil {
				input.unitKey = base.Amount.UnitKey
				input.amount = &base.Amount.Value
			}
			estimate, err := s.scoreContest(ctx, input, target.ContestID)
			if err != nil {
				return nil, err
			}
			if estimate != nil {
				tracking = trackingFromEstimate(base, *estimate)
			}
		}
		attachments = append(attachments, logscore.ContestTracking{
			RegistrationID: target.RegistrationID,
			ContestID:      target.ContestID,
			Tracking:       tracking,
		})
	}
	return attachments, nil
}
