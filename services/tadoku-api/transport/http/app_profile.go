package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

func (s *server) ImmersionAppFindByID(
	ctx context.Context,
	request openapi.ImmersionAppFindByIDRequestObject,
) (openapi.ImmersionAppFindByIDResponseObject, error) {
	app, err := s.application.AppProfile(ctx, request.Id)
	if err != nil {
		s.logOperationError(ctx, "find published app", err)
		return nil, err
	}
	response := openapi.ImmersionAppFindByID200JSONResponse{
		Name:             app.Name,
		OwnerId:          app.OwnerID,
		OwnerDisplayName: app.OwnerDisplayName,
		Reviewed:         app.Reviewed,
	}
	for _, scope := range app.Scopes {
		response.Scopes = append(response.Scopes, openapi.ImmersionAppProfileScopes(scope))
	}
	return response, nil
}
