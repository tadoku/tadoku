package featureflags

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
)

type PublicDecisions struct {
	ReleaseWebV3 bool
}

func (e *Evaluator) EvaluatePublic(ctx context.Context, actor identity.Actor) PublicDecisions {
	return PublicDecisions{
		ReleaseWebV3: e.Boolean(ctx, ReleaseWebV3, actor),
	}
}
