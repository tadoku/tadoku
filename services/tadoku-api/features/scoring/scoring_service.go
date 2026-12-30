package scoring

import (
	"context"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

type Service struct {
	repository *ScoringRepository
	logInputs  *prometheus.CounterVec
}

// NewService registers tadoku_api_scoring_log_inputs_total and panics if it is already registered.
func NewService(repository *ScoringRepository, registerer prometheus.Registerer) *Service {
	logInputs := prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "tadoku_api_scoring_log_inputs_total",
		Help: "Log inputs scored on create or update by whether a platform rule matched.",
	}, []string{"outcome", "tenant_kind"})
	registerer.MustRegister(logInputs)
	logInputs.WithLabelValues("matched", "production")
	logInputs.WithLabelValues("unmatched", "production")
	return &Service{repository: repository, logInputs: logInputs}
}

func (s *Service) ScoreLog(
	ctx context.Context,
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
	platform, matched, err := s.ScorePlatform(ctx, parameters)
	if err != nil {
		return logscore.Result{}, err
	}

	official := make([]bool, 0, len(targets))
	for _, target := range targets {
		official = append(official, target.Official)
	}
	result := logscore.Result{
		ActivityID:       input.ActivityID,
		LanguageCode:     input.LanguageCode,
		Tags:             tags,
		Tracking:         trackingFromEstimate(baseTracking(parameters, unit), platform),
		EligibleOfficial: logscore.EligibleOfficial(official),
	}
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

	outcome := "unmatched"
	if matched {
		outcome = "matched"
	}
	s.logInputs.WithLabelValues(outcome, tenant.MetricKind(ctx)).Inc()
	return result, nil
}

func (s *Service) NormalizeLogInput(input logscore.Input) (logscore.Input, error) {
	if input.ActivityID == 0 {
		return logscore.Input{}, errx.NewInvalidInputError("activity_id is required")
	}
	if err := validateLanguageCode(input.LanguageCode); err != nil {
		return logscore.Input{}, err
	}
	tags, err := normalizeTags(input.Tags)
	if err != nil {
		return logscore.Input{}, err
	}
	input.Tags = tags
	return input, nil
}

func baseTracking(parameters PreviewParameters, unit *activities.Unit) logscore.Tracking {
	tracking := logscore.Tracking{DurationSeconds: parameters.DurationSeconds}
	if unit != nil {
		tracking.Amount = &logscore.Amount{
			UnitKey:  unit.Key,
			Value:    *parameters.Amount,
			Modifier: unit.Modifier,
		}
	}
	return tracking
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
		attachments = append(attachments, logscore.ContestTracking{
			RegistrationID: target.RegistrationID,
			ContestID:      target.ContestID,
			Tracking:       tracking,
		})
	}
	return attachments, nil
}
