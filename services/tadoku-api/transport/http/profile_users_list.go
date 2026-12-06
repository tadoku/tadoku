package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ProfileUsersList(
	ctx context.Context,
	request openapi.ProfileUsersListRequestObject,
) (openapi.ProfileUsersListResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 20, 100)
	if err != nil {
		return nil, err
	}

	query := ""
	if request.Params.Query != nil {
		query = *request.Params.Query
	}

	result, err := s.application.ListUsers(ctx, page, query)
	if err != nil {
		s.logOperationError(ctx, "list users", err)
		return nil, err
	}

	users := make([]openapi.ProfileUserListEntry, 0, len(result.Users))
	for _, user := range result.Users {
		entry := openapi.ProfileUserListEntry{
			Id:          user.ID,
			DisplayName: user.DisplayName,
			Email:       user.Email,
			CreatedAt:   user.CreatedAt,
		}
		if user.Role != "user" {
			role := user.Role
			entry.Role = &role
		}
		users = append(users, entry)
	}

	return openapi.ProfileUsersList200JSONResponse{
		Users:     users,
		TotalSize: result.TotalSize,
	}, nil
}
