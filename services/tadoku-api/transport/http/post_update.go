package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

func (s *server) ContentPostUpdate(
	ctx context.Context,
	request openapi.ContentPostUpdateRequestObject,
) (openapi.ContentPostUpdateResponseObject, error) {
	id, err := parseUUID(request.Slug)
	if err != nil {
		return nil, err
	}

	var body openapi.ContentPostUpdateJSONRequestBody
	if request.Body != nil {
		body = *request.Body
	}
	publishedAt := body.PublishedAt
	if publishedAt != nil {
		value := publishedAt.UTC()
		publishedAt = &value
	}
	item, err := s.application.UpdatePost(ctx, api.UpdatePostParameters{
		ID:          id,
		Namespace:   request.Namespace,
		Slug:        body.Slug,
		Title:       body.Title,
		Content:     body.Content,
		PublishedAt: publishedAt,
	})
	if err != nil {
		s.logOperationError(ctx, "update post", err)
		return nil, err
	}

	return openapi.ContentPostUpdate200JSONResponse{
		Id:          &item.ID,
		Slug:        item.Slug,
		Title:       item.Title,
		Content:     item.Content,
		PublishedAt: item.PublishedAt,
	}, nil
}
