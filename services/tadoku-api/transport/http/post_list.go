package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ContentPostList(
	ctx context.Context,
	request openapi.ContentPostListRequestObject,
) (openapi.ContentPostListResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 10, 100)
	if err != nil {
		return nil, err
	}

	includeDrafts := false
	if request.Params.IncludeDrafts != nil {
		includeDrafts = *request.Params.IncludeDrafts
	}

	result, err := s.application.ListPosts(ctx, request.Namespace, includeDrafts, page)
	if err != nil {
		s.logOperationError(ctx, "list posts", err)
		return nil, err
	}

	response := openapi.ContentPostList200JSONResponse{
		Posts:         make([]openapi.ContentPost, 0, len(result.Posts)),
		NextPageToken: result.NextPageToken,
		TotalSize:     result.TotalSize,
	}
	for _, item := range result.Posts {
		response.Posts = append(response.Posts, openapi.ContentPost{
			Id:          &item.ID,
			Slug:        item.Slug,
			Title:       item.Title,
			Content:     item.Content,
			PublishedAt: item.PublishedAt,
			CreatedAt:   item.CreatedAt,
			UpdatedAt:   item.UpdatedAt,
		})
	}

	return response, nil
}
