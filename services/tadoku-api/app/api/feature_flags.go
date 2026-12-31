package api

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
)

type FeatureFlagDecisions = featureflags.PublicDecisions

func (a *Application) FeatureFlagDecisions(ctx context.Context) FeatureFlagDecisions {
	var guest identity.Actor
	user := identity.FromContext(ctx)
	if user == nil {
		return a.featureFlags.EvaluatePublic(ctx, guest)
	}
	return a.featureFlags.EvaluatePublic(ctx, user.Actor)
}

func (a *Application) admitFlaggedAdmin(ctx context.Context, flag featureflags.BooleanFlag) error {
	if err := a.admitFlaggedUser(ctx, flag); err != nil {
		return err
	}
	return a.roles.RequireAdmin(ctx)
}

func (a *Application) admitFlaggedUser(ctx context.Context, flag featureflags.BooleanFlag) error {
	if _, ok := identity.ActorID(ctx); !ok {
		return errx.NewUnauthorizedError("unauthorized")
	}
	if !a.featureFlags.Boolean(ctx, flag, identity.FromContext(ctx).Actor) {
		return errx.NewNotFoundError("not found")
	}
	return a.permissions.RequireAuthenticated(ctx)
}
