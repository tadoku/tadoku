package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

func (s *server) ContentPostNamespaceList(
	ctx context.Context,
	_ openapi.ContentPostNamespaceListRequestObject,
) (openapi.ContentPostNamespaceListResponseObject, error) {
	namespaces, err := s.application.ListPostNamespaces(ctx)
	if err != nil {
		s.logOperationError(ctx, "list post namespaces", err)
		return nil, err
	}

	response := openapi.ContentPostNamespaceList200JSONResponse{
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
