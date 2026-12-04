package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

func (s *server) ProfileUserFindByID(
	ctx context.Context,
	request openapi.ProfileUserFindByIDRequestObject,
) (openapi.ProfileUserFindByIDResponseObject, error) {
	user, err := s.application.FindUser(ctx, request.Id)
	if err != nil {
		s.logOperationError(ctx, "find user", err)
		return nil, err
	}

	entry := openapi.ProfileUserFindByID200JSONResponse{
		Id:          user.ID,
		DisplayName: user.DisplayName,
		Email:       user.Email,
		CreatedAt:   user.CreatedAt,
	}
	if user.Role != "user" {
		role := user.Role
		entry.Role = &role
	}
	return entry, nil
}
