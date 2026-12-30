package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

func (s *server) ContentPostFindBySlug(
	ctx context.Context,
	request openapi.ContentPostFindBySlugRequestObject,
) (openapi.ContentPostFindBySlugResponseObject, error) {
	item, err := s.application.FindPostBySlug(ctx, request.Namespace, request.Slug)
	if err != nil {
		s.logOperationError(ctx, "find post by slug", err)
		return nil, err
	}

	return openapi.ContentPostFindBySlug200JSONResponse(postResponse(item)), nil
}

func (s *server) ContentPostFindByID(
	ctx context.Context,
	request openapi.ContentPostFindByIDRequestObject,
) (openapi.ContentPostFindByIDResponseObject, error) {
	item, err := s.application.FindPostByID(ctx, request.Namespace, request.Id)
	if err != nil {
		s.logOperationError(ctx, "find post by ID", err)
		return nil, err
	}

	return openapi.ContentPostFindByID200JSONResponse(postResponse(item)), nil
}

func postResponse(item *api.Post) openapi.ContentPost {
	return openapi.ContentPost{
		Id:          &item.ID,
		Slug:        item.Slug,
		Title:       item.Title,
		Content:     item.Content,
		PublishedAt: item.PublishedAt,
		CreatedAt:   item.CreatedAt,
		UpdatedAt:   item.UpdatedAt,
	}
}
