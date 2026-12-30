package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

func (s *server) IdentityOAuthAppList(
	ctx context.Context,
	_ openapi.IdentityOAuthAppListRequestObject,
) (openapi.IdentityOAuthAppListResponseObject, error) {
	apps, err := s.application.OAuthApps(ctx, identityCookies(ctx))
	if err != nil {
		s.logOperationError(ctx, "list OAuth apps", err)
		return nil, err
	}

	response := openapi.IdentityOAuthAppList200JSONResponse{Apps: make([]openapi.IdentityOAuthApp, 0, len(apps))}
	for _, app := range apps {
		response.Apps = append(response.Apps, oauthApp(app))
	}
	return response, nil
}

func (s *server) IdentityOAuthAppCreate(
	ctx context.Context,
	request openapi.IdentityOAuthAppCreateRequestObject,
) (openapi.IdentityOAuthAppCreateResponseObject, error) {
	var form api.OAuthNewApp
	if request.Body != nil {
		form = api.OAuthNewApp{
			Publish:      request.Body.Publish != nil && *request.Body.Publish,
			Name:         request.Body.Name,
			Scopes:       oauthScopes(request.Body.Scopes),
			Server:       request.Body.Server,
			RedirectURIs: request.Body.RedirectUris,
		}
	}

	created, err := s.application.CreateOAuthApp(ctx, identityCookies(ctx), form)
	if err != nil {
		s.logOperationError(ctx, "create OAuth app", err)
		return nil, err
	}

	response := openapi.IdentityOAuthAppCreate201JSONResponse{App: oauthApp(created.App)}
	if created.App.HasSecret {
		response.ClientSecret = &created.Secret
	}
	return response, nil
}

func (s *server) IdentityOAuthAppFind(
	ctx context.Context,
	request openapi.IdentityOAuthAppFindRequestObject,
) (openapi.IdentityOAuthAppFindResponseObject, error) {
	app, err := s.application.OAuthApp(ctx, identityCookies(ctx), request.Id)
	if err != nil {
		s.logOperationError(ctx, "find OAuth app", err)
		return nil, err
	}
	return openapi.IdentityOAuthAppFind200JSONResponse(oauthApp(app)), nil
}

func (s *server) IdentityOAuthAppUpdate(
	ctx context.Context,
	request openapi.IdentityOAuthAppUpdateRequestObject,
) (openapi.IdentityOAuthAppUpdateResponseObject, error) {
	var change api.OAuthAppChange
	if request.Body != nil {
		change = api.OAuthAppChange{
			Publish:      request.Body.Publish != nil && *request.Body.Publish,
			Scopes:       oauthScopes(request.Body.Scopes),
			RedirectURIs: request.Body.RedirectUris,
		}
	}

	app, err := s.application.UpdateOAuthApp(ctx, identityCookies(ctx), request.Id, change)
	if err != nil {
		s.logOperationError(ctx, "update OAuth app", err)
		return nil, err
	}
	return openapi.IdentityOAuthAppUpdate200JSONResponse(oauthApp(app)), nil
}

func (s *server) IdentityOAuthAppDelete(
	ctx context.Context,
	request openapi.IdentityOAuthAppDeleteRequestObject,
) (openapi.IdentityOAuthAppDeleteResponseObject, error) {
	if err := s.application.DeleteOAuthApp(ctx, identityCookies(ctx), request.Id); err != nil {
		s.logOperationError(ctx, "delete OAuth app", err)
		return nil, err
	}
	return openapi.IdentityOAuthAppDelete204Response{}, nil
}

func (s *server) IdentityOAuthAppSecretRegenerate(
	ctx context.Context,
	request openapi.IdentityOAuthAppSecretRegenerateRequestObject,
) (openapi.IdentityOAuthAppSecretRegenerateResponseObject, error) {
	secret, err := s.application.RegenerateOAuthAppSecret(ctx, identityCookies(ctx), request.Id)
	if err != nil {
		s.logOperationError(ctx, "regenerate OAuth app secret", err)
		return nil, err
	}
	return openapi.IdentityOAuthAppSecretRegenerate200JSONResponse{ClientSecret: secret}, nil
}

func (s *server) IdentityOAuthConnectionList(
	ctx context.Context,
	_ openapi.IdentityOAuthConnectionListRequestObject,
) (openapi.IdentityOAuthConnectionListResponseObject, error) {
	connections, err := s.application.OAuthConnections(ctx, identityCookies(ctx))
	if err != nil {
		s.logOperationError(ctx, "list OAuth connections", err)
		return nil, err
	}

	response := openapi.IdentityOAuthConnectionList200JSONResponse{
		Connections: make([]openapi.IdentityOAuthConnection, 0, len(connections)),
	}
	for _, connection := range connections {
		response.Connections = append(response.Connections, openapi.IdentityOAuthConnection{
			AppId:            connection.AppID,
			AppName:          connection.AppName,
			OwnerDisplayName: connection.OwnerDisplayName,
			Status:           openapi.IdentityOAuthConnectionStatus(oauthAppStatus(connection.Status)),
			Scopes:           wireScopes(connection.Scopes),
			ConnectedAt:      connection.ConnectedAt,
			LogAttribution:   connection.LogAttribution,
			LastUsedAt:       connection.LastUsedAt,
		})
	}
	return response, nil
}

func (s *server) IdentityOAuthConnectionAllowLogAttribution(
	ctx context.Context,
	request openapi.IdentityOAuthConnectionAllowLogAttributionRequestObject,
) (openapi.IdentityOAuthConnectionAllowLogAttributionResponseObject, error) {
	if err := s.application.AllowOAuthLogAttribution(ctx, identityCookies(ctx), request.AppId); err != nil {
		s.logOperationError(ctx, "allow OAuth log attribution", err)
		return nil, err
	}
	return openapi.IdentityOAuthConnectionAllowLogAttribution204Response{}, nil
}

func (s *server) IdentityOAuthConnectionDelete(
	ctx context.Context,
	request openapi.IdentityOAuthConnectionDeleteRequestObject,
) (openapi.IdentityOAuthConnectionDeleteResponseObject, error) {
	if err := s.application.RemoveOAuthConnection(ctx, identityCookies(ctx), request.AppId); err != nil {
		s.logOperationError(ctx, "remove OAuth connection", err)
		return nil, err
	}
	return openapi.IdentityOAuthConnectionDelete204Response{}, nil
}

func identityCookies(ctx context.Context) api.IdentityCookieHeader {
	return ctx.Value(identityRequestKey{}).(identityRequestMetadata).cookies
}

func oauthApp(app api.OAuthApp) openapi.IdentityOAuthApp {
	wire := openapi.IdentityOAuthApp{
		Published:      pointer(app.Published),
		Id:             app.ID,
		Name:           app.Name,
		ClientId:       app.ClientID,
		HasSecret:      app.HasSecret,
		Scopes:         wireScopes(app.Scopes),
		RedirectUris:   app.RedirectURIs,
		Status:         openapi.IdentityOAuthAppStatus(oauthAppStatus(app.Status)),
		ConnectedUsers: app.ConnectedUsers,
		CreatedAt:      app.CreatedAt,
	}
	switch status := app.Status.(type) {
	case api.OAuthAppSuspended:
		wire.Moderation = &openapi.IdentityOAuthModeration{At: status.At, Reason: status.Reason}
	case api.OAuthAppRejected:
		wire.Moderation = &openapi.IdentityOAuthModeration{At: status.At, Reason: status.Reason}
	}
	return wire
}

func oauthAppStatus(status api.OAuthAppStatus) string {
	switch status.(type) {
	case api.OAuthAppApproved:
		return "approved"
	case api.OAuthAppSuspended:
		return "suspended"
	case api.OAuthAppRejected:
		return "rejected"
	default:
		return "needs_review"
	}
}

func oauthScopes(scopes []openapi.IdentityOAuthScope) []string {
	result := make([]string, 0, len(scopes))
	for _, scope := range scopes {
		result = append(result, string(scope))
	}
	return result
}

func wireScopes(scopes []api.OAuthScope) []openapi.IdentityOAuthScope {
	result := make([]openapi.IdentityOAuthScope, 0, len(scopes))
	for _, scope := range scopes {
		result = append(result, openapi.IdentityOAuthScope(scope))
	}
	return result
}
