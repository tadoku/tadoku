package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/features/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/features/scoring"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type ContestList = contests.ContestList

func (a *Application) AdmitContestModeration(ctx context.Context) error {
	return a.admitFlaggedUser(ctx, featureflags.ContestModeration)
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
	change, err := a.prepareContestRegistration(ctx, userID, params)
	if err != nil {
		return RegistrationImpact{}, err
	}
	return a.contests.PreviewRegistration(ctx, change)
}

func (a *Application) ModerationRegistrationUpdate(
	ctx context.Context,
	userID uuid.UUID,
	params ContestRegistrationUpsertParameters,
	revision string,
) error {
	if err := a.AdmitContestModeration(ctx); err != nil {
		return err
	}
	actor, err := identity.RequireActorID(ctx)
	if err != nil {
		return err
	}

	return postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		if err := a.profile.LockUser(ctx, userID); err != nil {
			return err
		}
		change, err := a.prepareContestRegistration(ctx, userID, params)
		if err != nil {
			return err
		}
		at := timex.Now(ctx)
		result, err := a.contests.UpdateRegistration(ctx, change, revision, at)
		if err != nil || result == nil {
			return err
		}
		if err := a.applyRegistrationWithdrawals(ctx, *result, at); err != nil {
			return err
		}

		return a.audit.RecordAt(ctx, audit.Event{
			ActorID: actor,
			Subject: &userID,
			Action:  "update_registration",
			Metadata: map[string]any{
				"contest_id":         params.ContestID.String(),
				"previous_languages": result.PreviousLanguages,
				"language_codes":     params.LanguageCodes,
				"removed_log_count":  len(result.WithdrawnLogIDs),
				"removed_score":      result.RemovedScore,
			},
		}, at)
	})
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

type ModerationScoreParameters = logs.ModerationScoreParameters

type ModerationScore struct {
	Score    float32
	Revision string
}

func (a *Application) ModerationScorePreview(
	ctx context.Context,
	contestID, userID, logID uuid.UUID,
	p ModerationScoreParameters,
) (ModerationScore, error) {
	if err := a.AdmitContestModeration(ctx); err != nil {
		return ModerationScore{}, err
	}
	if err := a.contests.RequireModerationParticipant(ctx, contestID, userID); err != nil {
		return ModerationScore{}, err
	}
	log, err := a.logs.FindParticipantEntry(ctx, contestID, userID, logID)
	if err != nil {
		return ModerationScore{}, err
	}
	preview, err := a.scoring.Preview(ctx, scoring.PreviewParameters{
		ActivityID: log.Activity.ID, LanguageCode: log.LanguageCode,
		UnitKey: p.UnitKey, Amount: p.Amount, DurationSeconds: p.DurationSeconds, Tags: p.Tags,
		Contests: []scoring.PreviewContest{{ContestID: contestID}},
	})
	if err != nil {
		return ModerationScore{}, err
	}
	score := preview.Contests[0].Estimate.Score
	revision, err := logs.CorrectionRevision(contestID, log, p, score)
	return ModerationScore{Score: score, Revision: revision}, err
}

type LogCorrection = logs.LogCorrection

func (a *Application) ModerationLogCorrection(
	ctx context.Context,
	contestID, userID, logID uuid.UUID,
	p LogCorrection,
) error {
	if err := a.AdmitContestModeration(ctx); err != nil {
		return err
	}
	actor, err := identity.RequireActorID(ctx)
	if err != nil {
		return err
	}

	return postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		contest, err := a.contests.FindContestByID(ctx, contestID, false)
		if err != nil {
			return err
		}
		if err := a.requireOwnerOrAdmin(ctx, contest.OwnerUserID); err != nil {
			return err
		}
		if err := a.profile.LockUser(ctx, userID); err != nil {
			return err
		}

		at := timex.Now(ctx)
		registration, err := a.contests.FindRegistration(ctx, userID, contestID)
		if err != nil {
			return err
		}
		log, err := a.logs.FindParticipantEntry(ctx, contestID, userID, logID)
		if err != nil {
			return err
		}

		correction, err := a.logs.PrepareContestCorrection(ctx, contestID, log, p, contest.ContestEnd, at)
		if err != nil {
			return err
		}
		target := logscore.Target{ContestID: contestID, RegistrationID: registration.ID, Official: contest.Official}
		scored, err := a.scoring.ScoreLog(ctx, correction.Input(), []logscore.Target{target})
		if err != nil {
			return err
		}

		change, err := correction.WithScore(scored)
		if err != nil {
			return err
		}
		result, err := a.logs.CorrectContestLog(ctx, change)
		if err != nil || len(result.Events) == 0 {
			return err
		}
		if err := a.contestEvents.Append(ctx, result.Events, at); err != nil {
			return err
		}
		return a.audit.RecordAt(ctx, audit.Event{
			ActorID: actor, Subject: &userID, Action: "correct_log",
			Metadata: map[string]any{
				"contest_id": contestID.String(), "log_id": logID.String(),
				"previous_score": log.Tracking.Score, "score": scored.ContestTrackings[0].Tracking.Score,
			},
		}, at)
	})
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
