package http

import (
	"context"
	"fmt"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

func (s *server) ProfileUserFindByID(
	ctx context.Context,
	request openapi.ProfileUserFindByIDRequestObject,
) (openapi.ProfileUserFindByIDResponseObject, error) {
	found, err := s.application.FindUser(ctx, request.Id)
	if err != nil {
		s.logOperationError(ctx, "find user", err)
		return nil, err
	}

	var response openapi.ProfileUser
	switch user := found.(type) {
	case api.ActiveUser:
		entry := openapi.ProfileActiveUser{
			Id:          user.ID,
			DisplayName: user.DisplayName,
			Email:       user.Email,
			CreatedAt:   user.CreatedAt,
		}
		if user.Role != "user" {
			role := user.Role
			entry.Role = &role
		}
		if user.DeletionFiled {
			entry.DeletionFiled = &user.DeletionFiled
		}
		err = response.FromProfileActiveUser(entry)
	case api.DeletedUser:
		err = response.FromProfileDeletedUser(openapi.ProfileDeletedUser{
			Id:          user.ID.String(),
			DisplayName: user.DisplayName,
			DeletedAt:   user.DeletedAt.UTC().Format(time.RFC3339),
		})
	default:
		err = fmt.Errorf("find user: unexpected %T", found)
	}
	if err != nil {
		return nil, err
	}
	return openapi.ProfileUserFindByID200JSONResponse(response), nil
}
