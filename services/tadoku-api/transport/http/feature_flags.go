package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

const privateNoStore = "private, no-store"

// ImmersionFeatureFlagDecisions converts the decisions rather than copying fields, so the build fails while the
// schema and the flag contract differ.
func (s *server) ImmersionFeatureFlagDecisions(
	ctx context.Context,
	_ openapi.ImmersionFeatureFlagDecisionsRequestObject,
) (openapi.ImmersionFeatureFlagDecisionsResponseObject, error) {
	decisions := s.application.FeatureFlagDecisions(ctx)
	return openapi.ImmersionFeatureFlagDecisions200JSONResponse{
		Body: openapi.ImmersionFeatureFlagDecisionsResponse{
			Decisions: openapi.ImmersionFeatureFlagDecisions(decisions),
		},
		Headers: openapi.ImmersionFeatureFlagDecisions200ResponseHeaders{
			CacheControl: pointer(privateNoStore),
		},
	}, nil
}

func pointer[T any](value T) *T {
	return &value
}
