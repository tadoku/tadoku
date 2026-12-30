package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/features/scoring"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

type ContestList = contests.ContestList

func (a *Application) AdmitContestModeration(ctx context.Context) error {
	return a.admitFlaggedAdmin(ctx, featureflags.ContestModeration)
}

func (a *Application) ModerationContestList(
	ctx context.Context,
	official bool,
	page paging.Page,
) (*ContestList, error) {
	if err := a.AdmitContestModeration(ctx); err != nil {
		return nil, err
	}

	return a.contests.ListContests(ctx, contests.ListParameters{Official: official, Page: page}, nil, true)
}

type ParticipantListParameters = contests.ParticipantListParameters
type ParticipantList = contests.ParticipantList

func (a *Application) ModerationParticipantList(
	ctx context.Context,
	params ParticipantListParameters,
) (*ParticipantList, error) {
	if err := a.AdmitContestModeration(ctx); err != nil {
		return nil, err
	}
	return a.contests.ListModerationParticipants(ctx, params)
}

type RegistrationImpact = contests.RegistrationImpact

func (a *Application) ModerationRegistrationPreview(
	ctx context.Context,
	userID uuid.UUID,
	params ContestRegistrationUpsertParameters,
) (RegistrationImpact, error) {
	if err := a.AdmitContestModeration(ctx); err != nil {
		return RegistrationImpact{}, err
	}
	change, err := a.contests.PrepareRegistration(ctx, userID, params)
	if err != nil {
		return RegistrationImpact{}, err
	}
	if err := a.languages.RequireExistingLanguages(ctx, params.LanguageCodes); err != nil {
		return RegistrationImpact{}, err
	}
	return a.contests.PreviewRegistration(ctx, change)
}

func (a *Application) ModerationParticipantLogs(
	ctx context.Context,
	contestID, userID uuid.UUID,
	page paging.Page,
) (*LogList, error) {
	if err := a.AdmitContestModeration(ctx); err != nil {
		return nil, err
	}
	if err := a.contests.RequireModerationParticipant(ctx, contestID, userID); err != nil {
		return nil, err
	}
	return a.logs.ListContestLogs(ctx, ContestLogsParameters{ContestID: contestID, UserID: &userID, Page: page})
}

func (a *Application) ModerationOriginalLog(ctx context.Context, contestID, userID, logID uuid.UUID) (*Log, error) {
	if err := a.AdmitContestModeration(ctx); err != nil {
		return nil, err
	}
	if err := a.contests.RequireModerationParticipant(ctx, contestID, userID); err != nil {
		return nil, err
	}
	return a.logs.FindOriginalContestLog(ctx, contestID, userID, logID)
}

type ModerationScoreParameters struct {
	UnitKey         *string
	Amount          *float32
	DurationSeconds *int32
	Tags            []string
}

func (a *Application) ModerationScorePreview(
	ctx context.Context,
	contestID, userID, logID uuid.UUID,
	p ModerationScoreParameters,
) (float32, error) {
	log, err := a.ModerationOriginalLog(ctx, contestID, userID, logID)
	if err != nil {
		return 0, err
	}
	preview, err := a.scoring.Preview(ctx, scoring.PreviewParameters{
		ActivityID:      log.Activity.ID,
		LanguageCode:    log.LanguageCode,
		UnitKey:         p.UnitKey,
		Amount:          p.Amount,
		DurationSeconds: p.DurationSeconds,
		Tags:            p.Tags,
		Contests:        []scoring.PreviewContest{{ContestID: contestID}},
	})
	if err != nil {
		return 0, err
	}
	return preview.Contests[0].Estimate.Score, nil
}

type ContestAuditParameters = audit.ContestEventsParameters

func (a *Application) ModerationContestAudit(
	ctx context.Context,
	params ContestAuditParameters,
) (*audit.ContestEventList, error) {
	if err := a.AdmitContestModeration(ctx); err != nil {
		return nil, err
	}
	if err := a.contests.RequireExistingContest(ctx, params.ContestID); err != nil {
		return nil, err
	}
	return a.audit.ListContestEvents(ctx, params)
}
