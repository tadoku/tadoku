package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ContentPageList(
	ctx context.Context,
	request openapi.ContentPageListRequestObject,
) (openapi.ContentPageListResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 10, 100)
	if err != nil {
		return nil, err
	}

	includeDrafts := false
	if request.Params.IncludeDrafts != nil {
		includeDrafts = *request.Params.IncludeDrafts
	}

	result, err := s.application.ListPages(ctx, request.Namespace, includeDrafts, page)
	if err != nil {
		s.logOperationError(ctx, "list pages", err)
		return nil, err
	}

	response := openapi.ContentPageList200JSONResponse{
		Pages:         make([]openapi.ContentPage, 0, len(result.Pages)),
		NextPageToken: result.NextPageToken,
		TotalSize:     result.TotalSize,
	}
	for _, item := range result.Pages {
		response.Pages = append(response.Pages, openapi.ContentPage{
			Id:          &item.ID,
			Slug:        item.Slug,
			Title:       item.Title,
			Html:        &item.HTML,
			PublishedAt: item.PublishedAt,
			CreatedAt:   item.CreatedAt,
			UpdatedAt:   item.UpdatedAt,
		})
	}

	return response, nil
}
