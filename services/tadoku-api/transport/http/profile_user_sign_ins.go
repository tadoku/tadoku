package http

import (
	"context"

	"github.com/oapi-codegen/nullable"
	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ProfileUserSignInsList(
	ctx context.Context,
	request openapi.ProfileUserSignInsListRequestObject,
) (openapi.ProfileUserSignInsListResponseObject, error) {
	listPage, err := paging.Parse(request.Params.PageSize, request.Params.Page, 20, 100)
	if err != nil {
		return nil, err
	}

	query := api.IdentityListSignIns{UserID: request.Id, Page: listPage}

	page, err := s.application.ListUserSignIns(ctx, query)
	if err != nil {
		s.logOperationError(ctx, "list user sign-ins", err)
		return nil, err
	}

	signIns := make([]openapi.ProfileSignIn, 0, len(page.SignIns))
	for _, signIn := range page.SignIns {
		entry := openapi.ProfileSignIn{
			SignedInAt:          signIn.SignedInAt,
			Method:              openapi.ProfileSignInMethod(signIn.Method),
			Browser:             openapi.ProfileSignInBrowser(signIn.Browser),
			BrowserMajorVersion: nullable.NewNullNullable[int](),
			Os:                  openapi.ProfileSignInOs(signIn.OS),
			IpAddress:           nullable.NewNullNullable[string](),
			UserAgent:           nullable.NewNullNullable[string](),
		}
		if signIn.BrowserMajorVersion != nil {
			entry.BrowserMajorVersion.Set(int(*signIn.BrowserMajorVersion))
		}
		if signIn.IPAddress != nil {
			entry.IpAddress.Set(signIn.IPAddress.String())
		}
		if signIn.UserAgent != nil {
			entry.UserAgent.Set(*signIn.UserAgent)
		}
		signIns = append(signIns, entry)
	}

	return openapi.ProfileUserSignInsList200JSONResponse{
		SignIns:       signIns,
		TotalSize:     page.TotalSize,
		NextPageToken: page.NextPageToken,
	}, nil
}
