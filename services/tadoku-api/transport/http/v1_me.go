package http

import (
	"context"

	v1 "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/v1"
)

func (s v1Server) MeGet(ctx context.Context, _ v1.MeGetRequestObject) (v1.MeGetResponseObject, error) {
	id, displayName, err := s.application.Me(ctx)
	if err != nil {
		s.logOperationError(ctx, "get v1 me", err)
		return nil, err
	}
	return v1.MeGet200JSONResponse{Id: id, DisplayName: displayName}, nil
}
