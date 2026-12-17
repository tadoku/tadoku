package api

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type OAuthAppEvent = audit.AppEvent

// OAuthAdminApp is an app on the admin Applications page, with its owner's display name.
type OAuthAdminApp struct {
	oauth.ModeratedApp
	OwnerDisplayName string
}

// OAuthAdminAppDetail is one app on the admin Applications page: when its owner joined, the logs it created in the
// last 7 days and its audit history, newest first.
type OAuthAdminAppDetail struct {
	OAuthAdminApp
	OwnerJoinedAt time.Time
	LogsThisWeek  int
	History       []OAuthAppEvent
}

// AdmitOAuthAdmin refuses a guest with 401, hides the admin Applications operations with 404 while oauth-apps is off
// for the signed-in caller, and refuses everyone but an administrator.
func (a *Application) AdmitOAuthAdmin(ctx context.Context) error {
	if _, ok := identity.ActorID(ctx); !ok {
		return errx.NewUnauthorizedError("unauthorized")
	}
	if !a.featureFlags.Boolean(ctx, featureflags.OauthApps, identity.FromContext(ctx).Actor) {
		return errx.NewNotFoundError("not found")
	}
	return a.roles.RequireAdmin(ctx)
}

func (a *Application) OAuthAdminApps(ctx context.Context) ([]OAuthAdminApp, error) {
	if err := a.AdmitOAuthAdmin(ctx); err != nil {
		return nil, err
	}

	apps, err := a.oauth.Apps(ctx)
	if err != nil {
		return nil, err
	}
	owners := make([]uuid.UUID, 0, len(apps))
	for _, app := range apps {
		owners = append(owners, app.OwnerID)
	}
	names, err := a.profile.DisplayNames(ctx, owners)
	if err != nil {
		return nil, err
	}

	result := make([]OAuthAdminApp, 0, len(apps))
	for _, app := range apps {
		result = append(result, OAuthAdminApp{ModeratedApp: app, OwnerDisplayName: names[app.OwnerID]})
	}
	return result, nil
}

func (a *Application) OAuthAdminApp(ctx context.Context, appID uuid.UUID) (OAuthAdminAppDetail, error) {
	if err := a.AdmitOAuthAdmin(ctx); err != nil {
		return OAuthAdminAppDetail{}, err
	}

	app, err := a.oauth.ModeratedApp(ctx, appID)
	if err != nil {
		return OAuthAdminAppDetail{}, err
	}
	names, err := a.profile.DisplayNames(ctx, []uuid.UUID{app.OwnerID})
	if err != nil {
		return OAuthAdminAppDetail{}, err
	}
	joined, err := a.profile.FetchAccountCreatedAt(ctx, app.OwnerID)
	if err != nil {
		return OAuthAdminAppDetail{}, err
	}
	logs, err := a.logs.AppLogsThisWeek(ctx, appID)
	if err != nil {
		return OAuthAdminAppDetail{}, err
	}
	history, err := a.audit.AppEvents(ctx, appID)
	if err != nil {
		return OAuthAdminAppDetail{}, err
	}

	return OAuthAdminAppDetail{
		OAuthAdminApp: OAuthAdminApp{ModeratedApp: app, OwnerDisplayName: names[app.OwnerID]},
		OwnerJoinedAt: joined,
		LogsThisWeek:  logs,
		History:       history,
	}, nil
}

// ModerateOAuthApp approves, suspends, unsuspends, rejects or deletes an app, and writes an audit record with the
// administrator, the app and the reason in the same transaction.
func (a *Application) ModerateOAuthApp(ctx context.Context, appID uuid.UUID, action, reason string) error {
	if err := a.AdmitOAuthAdmin(ctx); err != nil {
		return err
	}
	adminID, err := identity.RequireActorID(ctx)
	if err != nil {
		return err
	}
	moderation, err := oauth.ParseModeration(action, reason)
	if err != nil {
		return err
	}

	return postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		target, err := a.oauth.Moderate(ctx, appID, moderation, timex.Now(ctx))
		if err != nil {
			return err
		}
		return a.audit.Record(ctx, audit.Event{
			ActorID:     adminID,
			Subject:     &target.OwnerID,
			Action:      moderation.AuditAction(),
			Metadata:    map[string]any{"app_id": appID, "name": target.Name},
			Description: moderation.Reason(),
		})
	})
}
