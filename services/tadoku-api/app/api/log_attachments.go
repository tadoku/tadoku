package api

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

// UpdateLogContestRegistrations rejects a nil registrationIDs as a missing selection; pass an empty
// slice to detach every ongoing contest.
func (a *Application) UpdateLogContestRegistrations(
	ctx context.Context,
	logID uuid.UUID,
	registrationIDs []uuid.UUID,
) (*Log, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}

	log, err := a.logs.FindLog(ctx, logID)
	if err != nil {
		return nil, err
	}
	if err := a.requireLogOwnerOrAdmin(ctx, log.UserID); err != nil {
		return nil, err
	}
	if registrationIDs == nil {
		return nil, errx.NewInvalidInputError("registration_ids is required")
	}

	var updated *Log
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		mutationErr := a.profile.LockUser(ctx, log.UserID)
		if mutationErr != nil && !errors.Is(mutationErr, profile.ErrAccountDeletionInProgress) {
			return mutationErr
		}
		current, err := a.logs.FindLog(ctx, logID)
		if err != nil {
			return err
		}
		now := timex.Now(ctx)
		targets, err := a.contests.SelectRegistrationsForScoring(
			ctx, current.UserID, now, registrationIDs, current.LanguageCode, current.Activity.ID,
		)
		if err != nil {
			return err
		}

		toAttach, detachments, err := a.logs.PlanContestRegistrationUpdate(current, targets, now)
		if err != nil {
			return err
		}
		if len(toAttach) == 0 && len(detachments) == 0 {
			updated = current
			return nil
		}
		if mutationErr != nil {
			return mutationErr
		}

		attachments, err := a.scoring.ScoreLogAttachments(ctx, logscore.Input{
			ActivityID:   current.Activity.ID,
			LanguageCode: current.LanguageCode,
			Tags:         current.Tags,
		}, current.Tracking, toAttach)
		if err != nil {
			return err
		}
		result, err := a.logs.UpdateContestRegistrations(ctx, logID, now, attachments, detachments)
		if err != nil {
			return err
		}

		if err := a.contestEvents.Append(ctx, result.Events, now); err != nil {
			return err
		}
		updated, err = a.logs.FindLog(ctx, logID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

func (a *Application) DeleteLog(ctx context.Context, logID uuid.UUID) error {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return err
	}

	log, err := a.logs.FindLog(ctx, logID)
	if err != nil {
		return err
	}
	if err := a.requireLogOwnerOrAdmin(ctx, log.UserID); err != nil {
		return err
	}

	return postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		if err := a.profile.LockUser(ctx, log.UserID); err != nil {
			return err
		}
		now := timex.Now(ctx)
		result, err := a.logs.Delete(ctx, logID, now)
		if err != nil {
			return err
		}
		return a.contestEvents.Append(ctx, result.Events, now)
	})
}

func (a *Application) DetachContestLog(ctx context.Context, contestID, logID uuid.UUID, reason string) error {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return err
	}

	actorID, err := identity.RequireActorID(ctx)
	if err != nil {
		return err
	}
	contest, err := a.contests.FindContestByID(ctx, contestID, false)
	if err != nil {
		return err
	}
	if err := a.requireOwnerOrAdmin(ctx, contest.OwnerUserID); err != nil {
		return err
	}
	log, err := a.logs.FindLog(ctx, logID)
	if err != nil {
		return err
	}
	if err := validateDetachReason(reason); err != nil {
		return err
	}

	return postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		if err := a.profile.LockUser(ctx, log.UserID); err != nil {
			return err
		}
		if err := a.audit.Record(ctx, audit.Event{
			ActorID: actorID,
			Subject: &log.UserID,
			Action:  "detach_log",
			Metadata: map[string]any{
				"contest_id": contestID.String(),
				"log_id":     logID.String(),
			},
			Description: reason,
		}); err != nil {
			return err
		}
		now := timex.Now(ctx)
		result, err := a.logs.ModerateDetach(ctx, logID, contestID, now)
		if err != nil {
			return err
		}
		return a.contestEvents.Append(ctx, result.Events, now)
	})
}

func validateDetachReason(reason string) error {
	if !utf8.ValidString(reason) || strings.ContainsRune(reason, 0) {
		return errx.NewInvalidInputError("reason must be valid UTF-8 without a NUL character")
	}
	return nil
}
