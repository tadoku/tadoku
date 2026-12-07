package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	"github.com/tadoku/tadoku/services/tadoku-api/features/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/features/scoring"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

var ErrIdempotencyKeyReused = logs.ErrIdempotencyKeyReused

// LogCreateParameters is a create request. Its JSON form is what the stored idempotency fingerprint is made from:
// keep the names, and add a field with omitempty, so that requests stored before a change still match.
type LogCreateParameters struct {
	// IdempotencyKey makes a repeat of the same parameters return the log the first create made.
	IdempotencyKey  *uuid.UUID  `json:"-"`
	RegistrationIDs []uuid.UUID `json:"registration_ids,omitempty"`
	UnitKey         *string     `json:"unit_key,omitempty"`
	ActivityID      int32       `json:"activity_id"`
	LanguageCode    string      `json:"language_code"`
	Amount          *float32    `json:"amount,omitempty"`
	DurationSeconds *int32      `json:"duration_seconds,omitempty"`
	Tags            []string    `json:"tags,omitempty"`
	Description     *string     `json:"description,omitempty"`
}

type LogUpdateParameters struct {
	ID              uuid.UUID
	LanguageCode    *string
	UnitKey         *string
	Amount          *float32
	DurationSeconds *int32
	Tags            []string
	Description     *string
}

func (p LogCreateParameters) idempotency() (*logs.Idempotency, error) {
	if p.IdempotencyKey == nil {
		return nil, nil
	}
	idempotency, err := logs.NewIdempotency(*p.IdempotencyKey, p)
	if err != nil {
		return nil, err
	}
	return &idempotency, nil
}

// CreateLog creates the actor's log. A request that repeats an idempotency key returns the log its first run made,
// before anything is validated or written: what was valid then, such as an ongoing contest, may no longer be. The
// actor's users row lock keeps another create of theirs from running between that lookup and the insert.
func (a *Application) CreateLog(ctx context.Context, p LogCreateParameters) (*Log, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}
	actor := identity.FromContext(ctx)
	idempotency, err := p.idempotency()
	if err != nil {
		return nil, err
	}

	userID, err := a.profile.SynchronizeUser(ctx, actor, timex.Now(ctx))
	if err != nil {
		return nil, err
	}

	var id uuid.UUID
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		if err := a.profile.LockUser(ctx, userID); err != nil {
			return err
		}
		if idempotency != nil {
			created, found, err := a.logs.FindCreated(ctx, userID, *idempotency)
			if err != nil {
				return err
			}
			if found {
				id = created
				return nil
			}
		}
		now := timex.Now(ctx)

		input, err := a.scoring.NormalizeLogInput(logscore.Input{
			UnitKey:         p.UnitKey,
			ActivityID:      p.ActivityID,
			LanguageCode:    p.LanguageCode,
			Amount:          p.Amount,
			DurationSeconds: p.DurationSeconds,
			Tags:            p.Tags,
		})
		if err != nil {
			return err
		}
		if err := a.languages.RequireExistingLanguages(ctx, []string{input.LanguageCode}); err != nil {
			return err
		}

		var eligible []logscore.Target
		if len(p.RegistrationIDs) > 0 {
			eligible, err = a.contests.SelectRegistrationsForScoring(
				ctx,
				userID,
				now,
				p.RegistrationIDs,
				input.LanguageCode,
				input.ActivityID,
			)
			if err != nil {
				return err
			}
		}

		scored, err := a.scoring.ScoreLog(ctx, scoring.LogCreate, input, eligible)
		if err != nil {
			return err
		}
		result, err := a.logs.Create(ctx, userID, now, p.Description, scored, idempotency)
		if err != nil {
			return err
		}
		id = result.ID
		return a.contestEvents.Append(ctx, result.Events, now)
	})
	if err != nil {
		return nil, err
	}
	return a.logs.FindLog(ctx, id)
}

func (a *Application) UpdateLog(ctx context.Context, p LogUpdateParameters) (*Log, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}
	existing, err := a.logs.FindLog(ctx, p.ID)
	if err != nil {
		return nil, err
	}
	if err := a.requireOwnerOrAdmin(ctx, existing.UserID); err != nil {
		return nil, err
	}

	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		if err := a.profile.LockUser(ctx, existing.UserID); err != nil {
			return err
		}
		now := timex.Now(ctx)
		current, err := a.logs.FindLog(ctx, p.ID)
		if err != nil {
			return err
		}

		languageCode := current.LanguageCode
		if p.LanguageCode != nil && *p.LanguageCode != current.LanguageCode {
			if err := a.languages.RequireExistingLanguages(ctx, []string{*p.LanguageCode}); err != nil {
				return err
			}
			languageCode = *p.LanguageCode
		}

		input := logscore.Input{
			UnitKey:         p.UnitKey,
			ActivityID:      current.Activity.ID,
			LanguageCode:    languageCode,
			Amount:          p.Amount,
			DurationSeconds: p.DurationSeconds,
			Tags:            p.Tags,
		}
		eligible := a.logs.RegistrationsForRescoring(current, now)
		scored, err := a.scoring.ScoreLog(ctx, scoring.LogUpdate, input, eligible)
		if err != nil {
			return err
		}
		result, err := a.logs.Update(ctx, current, now, p.Description, scored)
		if err != nil {
			return err
		}
		return a.contestEvents.Append(ctx, result.Events, now)
	})
	if err != nil {
		return nil, err
	}
	return a.logs.FindLog(ctx, p.ID)
}
