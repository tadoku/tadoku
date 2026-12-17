package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func (s *server) ProfileOAuthAppList(
	ctx context.Context,
	_ openapi.ProfileOAuthAppListRequestObject,
) (openapi.ProfileOAuthAppListResponseObject, error) {
	apps, err := s.application.OAuthAdminApps(ctx)
	if err != nil {
		s.logOperationError(ctx, "list OAuth apps", err)
		return nil, err
	}

	response := openapi.ProfileOAuthAppList200JSONResponse{Apps: make([]openapi.ProfileOAuthApp, 0, len(apps))}
	for _, app := range apps {
		response.Apps = append(response.Apps, adminOAuthApp(app))
	}
	return response, nil
}

func (s *server) ProfileOAuthAppFind(
	ctx context.Context,
	request openapi.ProfileOAuthAppFindRequestObject,
) (openapi.ProfileOAuthAppFindResponseObject, error) {
	app, err := s.application.OAuthAdminApp(ctx, request.Id)
	if err != nil {
		s.logOperationError(ctx, "find OAuth app", err)
		return nil, err
	}

	summary := adminOAuthApp(app.OAuthAdminApp)
	response := openapi.ProfileOAuthAppFind200JSONResponse{
		Id:             summary.Id,
		Name:           summary.Name,
		Owner:          summary.Owner,
		Scopes:         make([]openapi.ProfileOAuthAppDetailScopes, 0, len(summary.Scopes)),
		Status:         openapi.ProfileOAuthAppDetailStatus(summary.Status),
		ConnectedUsers: summary.ConnectedUsers,
		CreatedAt:      summary.CreatedAt,
		ClientId:       app.ClientID,
		HasSecret:      app.HasSecret,
		RedirectUris:   app.RedirectURIs,
		JoinedAt:       app.OwnerJoinedAt,
		LastUsedAt:     app.LastUsedAt,
		LogsThisWeek:   app.LogsThisWeek,
		History:        adminOAuthAppHistory(app.History),
	}
	for _, scope := range summary.Scopes {
		response.Scopes = append(response.Scopes, openapi.ProfileOAuthAppDetailScopes(scope))
	}
	switch status := app.Status.(type) {
	case api.OAuthAppSuspended:
		response.Moderation = &openapi.ProfileOAuthAppModerationStatus{At: status.At, Reason: status.Reason}
	case api.OAuthAppRejected:
		response.Moderation = &openapi.ProfileOAuthAppModerationStatus{At: status.At, Reason: status.Reason}
	}
	return response, nil
}

func adminOAuthAppHistory(events []api.OAuthAppEvent) []openapi.ProfileOAuthAppEvent {
	history := make([]openapi.ProfileOAuthAppEvent, 0, len(events))
	for _, event := range events {
		wire := openapi.ProfileOAuthAppEvent{
			Id:         event.ID,
			OccurredAt: event.OccurredAt,
			Action:     openapi.ProfileOAuthAppEventAction(event.Action),
			Actor:      openapi.ProfileAuditEventUser{Id: event.Actor.ID},
		}
		wire.Actor.DisplayName.SetNull()
		if event.Actor.DisplayName != nil {
			wire.Actor.DisplayName.Set(*event.Actor.DisplayName)
		}
		if event.Reason != "" {
			wire.Reason = &event.Reason
		}
		history = append(history, wire)
	}
	return history
}

func (s *server) ProfileOAuthAppModerate(
	ctx context.Context,
	request openapi.ProfileOAuthAppModerateRequestObject,
) (openapi.ProfileOAuthAppModerateResponseObject, error) {
	var reason string
	if request.Body.Reason != nil {
		reason = *request.Body.Reason
	}

	err := s.application.ModerateOAuthApp(ctx, request.Id, string(request.Body.Action), reason)
	if code, _, _ := errx.Code(err); code == "app_status_changed" {
		return openapi.ProfileOAuthAppModerate409JSONResponse{Error: openapi.AppStatusChanged}, nil
	}
	if err != nil {
		s.logOperationError(ctx, "moderate OAuth app", err)
		return nil, err
	}
	return openapi.ProfileOAuthAppModerate204Response{}, nil
}

func adminOAuthApp(app api.OAuthAdminApp) openapi.ProfileOAuthApp {
	wire := openapi.ProfileOAuthApp{
		Id:             app.ID,
		Name:           app.Name,
		Owner:          openapi.ProfileOAuthAppOwner{Id: app.OwnerID, DisplayName: app.OwnerDisplayName},
		Scopes:         make([]openapi.ProfileOAuthAppScopes, 0, len(app.Scopes)),
		Status:         openapi.ProfileOAuthAppStatus(oauthAppStatus(app.Status)),
		ConnectedUsers: app.ConnectedUsers,
		CreatedAt:      app.CreatedAt,
	}
	for _, scope := range app.Scopes {
		wire.Scopes = append(wire.Scopes, openapi.ProfileOAuthAppScopes(scope))
	}
	return wire
}
