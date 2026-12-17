package http

import (
	"context"
	"strings"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	oauthserver "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/oauth"
)

func (s oauthProtocolServer) OAuthToken(
	ctx context.Context,
	request oauthserver.OAuthTokenRequestObject,
) (oauthserver.OAuthTokenResponseObject, error) {
	input, _ := ctx.Value(oauthTokenInputKey{}).(oauthTokenInput)
	form := request.Body
	tokens, err := s.application.OAuthToken(ctx, api.OAuthClientCredentials{
		Authorization: input.authorization,
		FormID:        formValue(form.ClientId),
		FormSecret:    formValue(form.ClientSecret),
	}, api.OAuthTokenRequest{
		Ambiguous:    input.ambiguous,
		GrantType:    form.GrantType,
		Code:         formValue(form.Code),
		RedirectURI:  formValue(form.RedirectUri),
		CodeVerifier: formValue(form.CodeVerifier),
		RefreshToken: formValue(form.RefreshToken),
		DeviceCode:   formValue(form.DeviceCode),
		Scope:        formValue(form.Scope),
	}, input.address)
	if err != nil {
		s.logOperationError(ctx, "OAuth token", err)
		return nil, err
	}
	scopes := make([]string, len(tokens.Scopes))
	for i, scope := range tokens.Scopes {
		scopes[i] = string(scope)
	}
	return oauthserver.OAuthToken200JSONResponse{Body: oauthserver.TokenResponse{
		AccessToken:  tokens.AccessToken,
		TokenType:    oauthserver.Bearer,
		ExpiresIn:    tokens.ExpiresIn,
		RefreshToken: tokens.RefreshToken,
		Scope:        strings.Join(scopes, " "),
	}}, nil
}

func (s oauthProtocolServer) OAuthDeviceAuthorization(
	ctx context.Context,
	request oauthserver.OAuthDeviceAuthorizationRequestObject,
) (oauthserver.OAuthDeviceAuthorizationResponseObject, error) {
	input, _ := ctx.Value(oauthTokenInputKey{}).(oauthTokenInput)
	form := request.Body
	device, err := s.application.OAuthDeviceAuthorization(ctx, api.OAuthClientCredentials{
		Authorization: input.authorization,
		FormID:        formValue(form.ClientId),
		FormSecret:    formValue(form.ClientSecret),
	}, api.OAuthDeviceRequest{Ambiguous: input.ambiguous, Scope: form.Scope}, input.address)
	if err != nil {
		s.logOperationError(ctx, "OAuth device authorization", err)
		return nil, err
	}
	return oauthserver.OAuthDeviceAuthorization200JSONResponse{Body: oauthserver.DeviceAuthorizationResponse{
		DeviceCode:      device.DeviceCode,
		UserCode:        device.UserCode,
		VerificationUri: device.VerificationURI,
		ExpiresIn:       device.ExpiresIn,
		Interval:        device.Interval,
	}}, nil
}

func (s oauthProtocolServer) OAuthRevoke(
	ctx context.Context,
	request oauthserver.OAuthRevokeRequestObject,
) (oauthserver.OAuthRevokeResponseObject, error) {
	input, _ := ctx.Value(oauthTokenInputKey{}).(oauthTokenInput)
	form := request.Body
	err := s.application.OAuthRevoke(ctx, api.OAuthClientCredentials{
		Authorization: input.authorization,
		FormID:        formValue(form.ClientId),
		FormSecret:    formValue(form.ClientSecret),
	}, api.OAuthRevokeRequest{Ambiguous: input.ambiguous, Token: form.Token}, input.address)
	if err != nil {
		s.logOperationError(ctx, "OAuth revoke", err)
		return nil, err
	}
	return oauthserver.OAuthRevoke200Response{}, nil
}

func (s oauthProtocolServer) OAuthMetadata(
	ctx context.Context,
	_ oauthserver.OAuthMetadataRequestObject,
) (oauthserver.OAuthMetadataResponseObject, error) {
	issuer, err := s.application.OAuthIssuer(ctx)
	if err != nil {
		s.logOperationError(ctx, "OAuth metadata", err)
		return nil, err
	}
	clientAuth := []string{"none", "client_secret_basic", "client_secret_post"}
	revocation, device := issuer+"/oauth/revoke", issuer+"/oauth/device_authorization"
	return oauthserver.OAuthMetadata200JSONResponse{
		Issuer:                      issuer,
		AuthorizationEndpoint:       issuer + "/oauth/authorize",
		TokenEndpoint:               issuer + "/oauth/token",
		RevocationEndpoint:          &revocation,
		DeviceAuthorizationEndpoint: &device,
		ScopesSupported: []oauthserver.Scope{
			oauthserver.ProfileRead, oauthserver.LogsRead, oauthserver.LogsWrite,
		},
		ResponseTypesSupported: []string{"code"},
		ResponseModesSupported: []string{"query"},
		GrantTypesSupported: []string{
			"authorization_code",
			"refresh_token",
			api.OAuthDeviceGrantType,
		},
		TokenEndpointAuthMethodsSupported:          clientAuth,
		RevocationEndpointAuthMethodsSupported:     &clientAuth,
		CodeChallengeMethodsSupported:              []string{"S256"},
		AuthorizationResponseIssParameterSupported: true,
	}, nil
}

func formValue(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}
