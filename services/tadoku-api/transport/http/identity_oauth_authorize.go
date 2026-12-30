package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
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
	consent := wireConsent(authorization)
	return openapi.IdentityOAuthAuthorizationFind200JSONResponse{Consent: &consent}, nil
}

func wireConsent(authorization api.OAuthAuthorization) openapi.IdentityOAuthConsent {
	consent := authorization.Consent
	response := openapi.IdentityOAuthConsent{
		AppId:            consent.AppID,
		AppName:          consent.AppName,
		OwnerDisplayName: authorization.OwnerDisplayName,
		Reviewed:         consent.Reviewed,
		Scopes:           wireScopes(consent.Scopes),
		CodePage:         consent.CodePage,
		Granted:          consent.Granted,
		GrantedScopes:    wireScopes(consent.GrantedScopes),
		Full:             consent.Full,
	}
	if consent.DiscloseLogAttribution {
		response.DiscloseLogAttribution = &consent.DiscloseLogAttribution
	}
	return response
}

func (s *server) IdentityOAuthAuthorizationDecide(
	ctx context.Context,
	request openapi.IdentityOAuthAuthorizationDecideRequestObject,
) (openapi.IdentityOAuthAuthorizationDecideResponseObject, error) {
	var query string
	var answer api.OAuthAnswer
	if request.Body != nil {
		query, answer.Allow = request.Body.Query, request.Body.Allow
		answer.AllowLogAttribution = request.Body.AllowLogAttribution != nil && *request.Body.AllowLogAttribution
	}

	location, err := s.application.DecideOAuthAuthorization(ctx, identityCookies(ctx), query, answer)
	if err != nil {
		s.logOperationError(ctx, "decide OAuth authorize request", err)
		return nil, err
	}
	return openapi.IdentityOAuthAuthorizationDecide200JSONResponse{Location: location}, nil
}

func (s *server) IdentityOAuthDeviceFind(
	ctx context.Context,
	request openapi.IdentityOAuthDeviceFindRequestObject,
) (openapi.IdentityOAuthDeviceFindResponseObject, error) {
	authorization, err := s.application.OAuthDevice(ctx, identityCookies(ctx), request.Params.UserCode)
	if err != nil {
		s.logOperationError(ctx, "check OAuth device code", err)
		return nil, err
	}
	return openapi.IdentityOAuthDeviceFind200JSONResponse(wireConsent(authorization)), nil
}

func (s *server) IdentityOAuthDeviceDecide(
	ctx context.Context,
	request openapi.IdentityOAuthDeviceDecideRequestObject,
) (openapi.IdentityOAuthDeviceDecideResponseObject, error) {
	var userCode string
	var answer api.OAuthAnswer
	if request.Body != nil {
		userCode, answer.Allow = request.Body.UserCode, request.Body.Allow
		answer.AllowLogAttribution = request.Body.AllowLogAttribution != nil && *request.Body.AllowLogAttribution
	}
	if err := s.application.DecideOAuthDevice(ctx, identityCookies(ctx), userCode, answer); err != nil {
		s.logOperationError(ctx, "decide OAuth device sign-in", err)
		return nil, err
	}
	return openapi.IdentityOAuthDeviceDecide204Response{}, nil
}
