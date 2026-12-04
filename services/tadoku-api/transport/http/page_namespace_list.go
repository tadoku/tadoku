package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

func (s *server) ContentPageNamespaceList(
	ctx context.Context,
	_ openapi.ContentPageNamespaceListRequestObject,
) (openapi.ContentPageNamespaceListResponseObject, error) {
	namespaces, err := s.application.ListPageNamespaces(ctx)
	if err != nil {
		s.logOperationError(ctx, "list page namespaces", err)
		return nil, err
	}

	response := openapi.ContentPageNamespaceList200JSONResponse{
		Namespaces: make([]openapi.ContentNamespace, 0, len(namespaces)),
	}
	for _, namespace := range namespaces {
		response.Namespaces = append(response.Namespaces, openapi.ContentNamespace{
			Namespace: namespace.Namespace,
			Count:     namespace.Count,
		})
	}

	return response, nil
}
