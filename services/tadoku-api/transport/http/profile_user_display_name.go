package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

func (s *server) ProfileUserDisplayNameUpdate(
	ctx context.Context,
	request openapi.ProfileUserDisplayNameUpdateRequestObject,
) (openapi.ProfileUserDisplayNameUpdateResponseObject, error) {
	rename := api.UserRename{UserID: request.Id, DisplayName: request.Body.DisplayName}
	if request.Body.Reason != nil {
		rename.Reason = *request.Body.Reason
	}

	if err := s.application.RenameUser(ctx, rename); err != nil {
		s.logOperationError(ctx, "rename user", err)
		return nil, err
	}

	return openapi.ProfileUserDisplayNameUpdate204Response{}, nil
}
