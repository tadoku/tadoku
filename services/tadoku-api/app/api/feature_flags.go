package api

import (
	"context"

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
