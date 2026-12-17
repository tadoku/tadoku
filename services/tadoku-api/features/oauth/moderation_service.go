package oauth

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

// Apps lists every app of the tenant, newest first. The caller authorizes the administrator.
// ponytail: one unpaged response, fine while each account owns at most 5 apps; page it when apps number thousands.
func (s *Service) Apps(ctx context.Context) ([]ModeratedApp, error) {
	return s.repository.apps(ctx, nil)
}

// ModeratedApp finds one app of the tenant. The caller authorizes the administrator.
func (s *Service) ModeratedApp(ctx context.Context, appID uuid.UUID) (ModeratedApp, error) {
	apps, err := s.repository.apps(ctx, &appID)
	if err != nil {
		return ModeratedApp{}, err
	}
	if len(apps) == 0 {
		return ModeratedApp{}, errAppNotFound
	}
	return apps[0], nil
}

// Moderate applies an administrator's moderation to the app under its row lock. Suspending keeps every connection;
// rejecting revokes every grant and token of the app; deleting removes the app with its grants, codes and tokens,
// and its logs lose the app.
func (s *Service) Moderate(
	ctx postgres.TxContext,
	appID uuid.UUID,
	moderation Moderation,
	at time.Time,
) (ModerationTarget, error) {
	locked, target, err := s.repository.lockApp(ctx, appID)
	if err != nil {
		return ModerationTarget{}, err
	}
	next, err := moderation.next(locked, at)
	if err != nil {
		return ModerationTarget{}, err
	}

	switch moderation.action {
	case "delete":
		return target, s.repository.deleteApp(ctx, appID)
	case "reject":
		if err := s.repository.revokeAppGrants(ctx, appID, at); err != nil {
			return ModerationTarget{}, err
		}
	}
	return target, s.repository.updateAppStatus(ctx, appID, next)
}

// RefuseSuspended returns ErrAppSuspended while Tadoku has suspended appID, read from storage on every request.
func (s *Service) RefuseSuspended(ctx context.Context, appID uuid.UUID) error {
	suspended, err := s.repository.appSuspended(ctx, appID)
	if err != nil {
		return err
	}
	if suspended {
		return ErrAppSuspended
	}
	return nil
}
