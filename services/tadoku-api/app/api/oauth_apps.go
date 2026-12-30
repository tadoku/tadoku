package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	requestidentity "github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type (
	OAuthApp          = oauth.App
	OAuthAppStatus    = oauth.AppStatus
	OAuthAppApproved  = oauth.AppApproved
	OAuthAppSuspended = oauth.AppSuspended
	OAuthAppRejected  = oauth.AppRejected
	OAuthNewApp       = oauth.NewApp
	OAuthAppChange    = oauth.AppChange
	OAuthCreatedApp   = oauth.CreatedApp
	OAuthScope        = oauth.Scope
)

// OAuthConnection is an app connected to the signed-in account, with its owner's display name.
type OAuthConnection struct {
	oauth.Connection
	OwnerDisplayName string
}

// AdmitOAuthAccount hides Your apps and Connected apps with 404 while oauth-apps is off for the caller, a guest
// included.
func (a *Application) AdmitOAuthAccount(ctx context.Context, header identity.CookieHeader) error {
	_, _, err := a.oauthSession(ctx, header)
	return err
}

func (a *Application) oauthSession(
	ctx context.Context,
	header identity.CookieHeader,
) (identity.AuthenticatedSession, bool, error) {
	session, err := a.identity.Session(ctx, header)
	if err != nil {
		return identity.AuthenticatedSession{}, false, err
	}
	authenticated, signedIn := session.(identity.AuthenticatedSession)

	if !a.featureFlags.Boolean(ctx, featureflags.OauthApps, requestidentity.Account(authenticated.Account.ID)) {
		return identity.AuthenticatedSession{}, false, errx.NewNotFoundError("not found")
	}
	return authenticated, signedIn, nil
}

// oauthAccount reads the session's account for Your apps and Connected apps. A banned account may still read and
// remove, but not create or change apps.
func (a *Application) oauthAccount(ctx context.Context, header identity.CookieHeader, changes bool) (uuid.UUID, error) {
	session, signedIn, err := a.oauthSession(ctx, header)
	if err != nil {
		return uuid.Nil, err
	}
	if !signedIn {
		return uuid.Nil, errx.NewUnauthorizedError("a valid session is required")
	}
	userID := session.Account.ID
	if !changes {
		return userID, nil
	}

	if err := a.roles.RequireNotBanned(ctx, userID); err != nil {
		return uuid.Nil, err
	}
	return userID, nil
}

type AppProfile struct {
	oauth.PublishedApp
	OwnerDisplayName string
}

// AppProfile is available to guests when the app's owner has OAuth apps enabled.
func (a *Application) AppProfile(ctx context.Context, appID uuid.UUID) (AppProfile, error) {
	app, err := a.oauth.PublishedApp(ctx, appID)
	if err != nil {
		return AppProfile{}, err
	}
	if !a.featureFlags.Boolean(ctx, featureflags.OauthApps, requestidentity.Account(app.OwnerID)) {
		return AppProfile{}, errx.NewNotFoundError("app not found")
	}
	names, err := a.profile.DisplayNames(ctx, []uuid.UUID{app.OwnerID})
	if err != nil {
		return AppProfile{}, err
	}
	return AppProfile{PublishedApp: app, OwnerDisplayName: names[app.OwnerID]}, nil
}

func (a *Application) OAuthApps(ctx context.Context, header identity.CookieHeader) ([]OAuthApp, error) {
	userID, err := a.oauthAccount(ctx, header, false)
	if err != nil {
		return nil, err
	}
	return a.oauth.OwnedApps(ctx, userID)
}

func (a *Application) OAuthApp(ctx context.Context, header identity.CookieHeader, appID uuid.UUID) (OAuthApp, error) {
	userID, err := a.oauthAccount(ctx, header, false)
	if err != nil {
		return OAuthApp{}, err
	}
	return a.oauth.OwnedApp(ctx, userID, appID)
}

func (a *Application) CreateOAuthApp(
	ctx context.Context,
	header identity.CookieHeader,
	form OAuthNewApp,
) (OAuthCreatedApp, error) {
	userID, err := a.oauthAccount(ctx, header, true)
	if err != nil {
		return OAuthCreatedApp{}, err
	}

	var created OAuthCreatedApp
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		var err error
		created, err = a.oauth.CreateApp(ctx, userID, form, timex.Now(ctx))
		if err != nil {
			return err
		}
		if err := a.jobqueue.Enqueue(ctx, created.Jobs...); err != nil {
			return err
		}
		return a.audit.Record(ctx, audit.Event{
			ActorID: userID,
			Subject: &userID,
			Action:  "create_oauth_app",
			Metadata: map[string]any{
				"app_id":        created.App.ID,
				"name":          created.App.Name,
				"published":     created.App.Published,
				"scopes":        created.App.Scopes,
				"has_secret":    created.App.HasSecret,
				"redirect_uris": created.App.RedirectURIs,
			},
		})
	})
	return created, err
}

func (a *Application) UpdateOAuthApp(
	ctx context.Context,
	header identity.CookieHeader,
	appID uuid.UUID,
	change OAuthAppChange,
) (OAuthApp, error) {
	userID, err := a.oauthAccount(ctx, header, true)
	if err != nil {
		return OAuthApp{}, err
	}

	var app OAuthApp
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		var err error
		app, err = a.oauth.UpdateApp(ctx, userID, appID, change)
		if err != nil {
			return err
		}
		return a.audit.Record(ctx, audit.Event{
			ActorID: userID,
			Subject: &userID,
			Action:  "update_oauth_app",
			Metadata: map[string]any{
				"app_id":        app.ID,
				"scopes":        app.Scopes,
				"published":     app.Published,
				"redirect_uris": app.RedirectURIs,
			},
		})
	})
	return app, err
}

func (a *Application) RegenerateOAuthAppSecret(
	ctx context.Context,
	header identity.CookieHeader,
	appID uuid.UUID,
) (string, error) {
	userID, err := a.oauthAccount(ctx, header, true)
	if err != nil {
		return "", err
	}

	var secret string
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		var err error
		secret, err = a.oauth.RegenerateSecret(ctx, userID, appID)
		if err != nil {
			return err
		}
		return a.audit.Record(ctx, audit.Event{
			ActorID:  userID,
			Subject:  &userID,
			Action:   "regenerate_oauth_app_secret",
			Metadata: map[string]any{"app_id": appID},
		})
	})
	return secret, err
}

func (a *Application) DeleteOAuthApp(ctx context.Context, header identity.CookieHeader, appID uuid.UUID) error {
	userID, err := a.oauthAccount(ctx, header, false)
	if err != nil {
		return err
	}

	return postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		name, err := a.oauth.DeleteApp(ctx, userID, appID)
		if err != nil {
			return err
		}
		return a.audit.Record(ctx, audit.Event{
			ActorID:  userID,
			Subject:  &userID,
			Action:   "delete_oauth_app",
			Metadata: map[string]any{"app_id": appID, "name": name},
		})
	})
}

func (a *Application) OAuthConnections(ctx context.Context, header identity.CookieHeader) ([]OAuthConnection, error) {
	userID, err := a.oauthAccount(ctx, header, false)
	if err != nil {
		return nil, err
	}

	connections, err := a.oauth.Connections(ctx, userID)
	if err != nil {
		return nil, err
	}
	owners := make([]uuid.UUID, 0, len(connections))
	for _, connection := range connections {
		owners = append(owners, connection.OwnerID)
	}
	names, err := a.profile.DisplayNames(ctx, owners)
	if err != nil {
		return nil, err
	}

	result := make([]OAuthConnection, 0, len(connections))
	for _, connection := range connections {
		result = append(result, OAuthConnection{Connection: connection, OwnerDisplayName: names[connection.OwnerID]})
	}
	return result, nil
}

func (a *Application) AllowOAuthLogAttribution(
	ctx context.Context,
	header identity.CookieHeader,
	appID uuid.UUID,
) error {
	userID, err := a.oauthAccount(ctx, header, true)
	if err != nil {
		return err
	}
	return postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		grantID, err := a.oauth.AllowLogAttribution(ctx, userID, appID)
		if err != nil {
			return err
		}
		return a.audit.Record(ctx, audit.Event{
			ActorID:  userID,
			Subject:  &userID,
			Action:   "allow_oauth_log_attribution",
			Metadata: map[string]any{"app_id": appID, "grant_id": grantID},
		})
	})
}

func (a *Application) RemoveOAuthConnection(ctx context.Context, header identity.CookieHeader, appID uuid.UUID) error {
	userID, err := a.oauthAccount(ctx, header, false)
	if err != nil {
		return err
	}

	return postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		grant, err := a.oauth.RemoveConnection(ctx, userID, appID, timex.Now(ctx))
		if err != nil {
			return err
		}
		return a.audit.Record(ctx, audit.Event{
			ActorID: userID,
			Subject: &userID,
			Action:  "revoke_oauth_grant",
			Metadata: map[string]any{
				"app_id":   grant.AppID,
				"grant_id": grant.ID,
				"source":   "connected_apps",
			},
		})
	})
}
