package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

func (s *server) IdentityOAuthAuthorizationFind(
	ctx context.Context,
	request openapi.IdentityOAuthAuthorizationFindRequestObject,
) (openapi.IdentityOAuthAuthorizationFindResponseObject, error) {
	authorization, err := s.application.OAuthAuthorization(ctx, identityCookies(ctx), request.Params.Query)
	if err != nil {
		s.logOperationError(ctx, "check OAuth authorize request", err)
		return nil, err
	}

	if authorization.Consent == nil {
		redirect := openapi.IdentityOAuthRedirect{Location: authorization.Redirect}
		return openapi.IdentityOAuthAuthorizationFind200JSONResponse{Redirect: &redirect}, nil
	}
	consent := authorization.Consent
	return openapi.IdentityOAuthAuthorizationFind200JSONResponse{Consent: &openapi.IdentityOAuthConsent{
		AppId:            consent.AppID,
		AppName:          consent.AppName,
		OwnerDisplayName: authorization.OwnerDisplayName,
		Reviewed:         consent.Reviewed,
		Scopes:           wireScopes(consent.Scopes),
		CodePage:         consent.CodePage,
		Granted:          consent.Granted,
		GrantedScopes:    wireScopes(consent.GrantedScopes),
		Full:             consent.Full,
	}}, nil
}

func (s *server) IdentityOAuthAuthorizationDecide(
	ctx context.Context,
	request openapi.IdentityOAuthAuthorizationDecideRequestObject,
) (openapi.IdentityOAuthAuthorizationDecideResponseObject, error) {
	var query string
	var allow bool
	if request.Body != nil {
		query, allow = request.Body.Query, request.Body.Allow
	}

	location, err := s.application.DecideOAuthAuthorization(ctx, identityCookies(ctx), query, allow)
	if err != nil {
		s.logOperationError(ctx, "decide OAuth authorize request", err)
		return nil, err
	}
	return openapi.IdentityOAuthAuthorizationDecide200JSONResponse{Location: location}, nil
}
