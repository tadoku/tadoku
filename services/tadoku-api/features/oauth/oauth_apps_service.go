package oauth

import (
	"context"
	"encoding/base64"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

const (
	maxOwnedApps       = 5
	maxRedirectURIs    = 10
	clientIDPrefix     = "tdk_app_"
	clientSecretPrefix = "tdk_secret_"
)

// CreateApp serializes concurrent creations for one owner, so an owner never exceeds 5 apps. Only an app created in the
// production tenant is announced to moderators, so test tenants never reach their channel.
func (s *Service) CreateApp(ctx postgres.TxContext, ownerID uuid.UUID, form NewApp, at time.Time) (CreatedApp, error) {
	name, err := parseAppName(form.Name)
	if err != nil {
		return CreatedApp{}, err
	}
	scopes, err := parseAppScopes(form.Scopes)
	if err != nil {
		return CreatedApp{}, err
	}
	redirectURIs, err := parseRedirectURIs(form.RedirectURIs)
	if err != nil {
		return CreatedApp{}, err
	}

	owned, err := s.repository.lockOwnedAppCount(ctx, ownerID)
	if err != nil {
		return CreatedApp{}, err
	}
	if owned >= maxOwnedApps {
		return CreatedApp{}, errAppLimitReached
	}

	clientID := uuidx.New(ctx)
	created := CreatedApp{App: App{
		ID:           uuidx.New(ctx),
		Name:         name,
		Published:    form.Publish,
		ClientID:     clientIDPrefix + base64.RawURLEncoding.EncodeToString(clientID[:]),
		HasSecret:    form.Server,
		Scopes:       scopes,
		RedirectURIs: redirectURIs,
		Status:       AppNeedsReview{},
		CreatedAt:    at,
	}}
	var secretHash *string
	if form.Server {
		secret, err := randomText(32)
		if err != nil {
			return CreatedApp{}, err
		}
		created.Secret = clientSecretPrefix + secret
		hash := tokenHash(created.Secret)
		secretHash = &hash
	}

	if err := s.repository.insertApp(ctx, ownerID, created.App, secretHash); err != nil {
		return CreatedApp{}, err
	}
	if Announced(ctx) {
		created.Jobs = []jobs.Job{jobs.AnnounceOAuthAppV1{
			OwnerID: ownerID, Name: name, Scopes: scopeStrings(scopes), Server: form.Server,
		}}
	}
	return created, nil
}

// Announced reports whether apps created in the context's tenant are announced on Discord. Only production's are, so
// branch and test tenants never reach the real channel.
func Announced(ctx context.Context) bool {
	key, _ := tenant.FromContext(ctx)
	return key == tenant.Production()
}

func (s *Service) PublishedApp(ctx context.Context, appID uuid.UUID) (PublishedApp, error) {
	app, found, err := s.repository.publishedApp(ctx, appID)
	if err != nil {
		return PublishedApp{}, err
	}
	if !found {
		return PublishedApp{}, errAppNotFound
	}
	return app, nil
}

func (s *Service) OwnedApps(ctx context.Context, ownerID uuid.UUID) ([]App, error) {
	return s.repository.ownedApps(ctx, ownerID, nil)
}

func (s *Service) OwnedApp(ctx context.Context, ownerID, appID uuid.UUID) (App, error) {
	apps, err := s.repository.ownedApps(ctx, ownerID, &appID)
	if err != nil {
		return App{}, err
	}
	if len(apps) == 0 {
		return App{}, errAppNotFound
	}
	return apps[0], nil
}

// UpdateApp replaces an active app's scopes and redirect URLs. Grants keep the scopes users approved: a removed scope
// stops working on the next request, and an added one needs consent when the app asks for it.
func (s *Service) UpdateApp(ctx postgres.TxContext, ownerID, appID uuid.UUID, change AppChange) (App, error) {
	scopes, err := parseAppScopes(change.Scopes)
	if err != nil {
		return App{}, err
	}
	redirectURIs, err := parseRedirectURIs(change.RedirectURIs)
	if err != nil {
		return App{}, err
	}

	locked, err := s.repository.lockOwnedApp(ctx, ownerID, appID)
	if err != nil {
		return App{}, err
	}
	if !appActive(locked.status) {
		return App{}, errAppNotActive
	}

	if err := s.repository.updateAppSettings(ctx, appID, scopes, redirectURIs, change.Publish); err != nil {
		return App{}, err
	}
	return s.OwnedApp(ctx, ownerID, appID)
}

// RegenerateSecret replaces an active server app's client secret at once; its connections are kept.
func (s *Service) RegenerateSecret(ctx postgres.TxContext, ownerID, appID uuid.UUID) (string, error) {
	locked, err := s.repository.lockOwnedApp(ctx, ownerID, appID)
	if err != nil {
		return "", err
	}
	if !appActive(locked.status) || !locked.hasSecret {
		return "", errAppNotActive
	}

	secretSuffix, err := randomText(32)
	if err != nil {
		return "", err
	}
	secret := clientSecretPrefix + secretSuffix
	if err := s.repository.updateAppSecret(ctx, appID, tokenHash(secret)); err != nil {
		return "", err
	}
	return secret, nil
}

// DeleteApp deletes the owner's app in any state with its grants, codes and tokens. Logs it added keep their data and
// lose the app. It returns the deleted app's name.
func (s *Service) DeleteApp(ctx postgres.TxContext, ownerID, appID uuid.UUID) (string, error) {
	locked, err := s.repository.lockOwnedApp(ctx, ownerID, appID)
	if err != nil {
		return "", err
	}
	return locked.name, s.repository.deleteApp(ctx, appID)
}

func (s *Service) Connections(ctx context.Context, userID uuid.UUID) ([]Connection, error) {
	connections, err := s.repository.connections(ctx, userID)
	if err != nil {
		return nil, err
	}
	for i := range connections {
		c := &connections[i]
		c.Scopes = effectiveScopes(c.Scopes, c.appScopes)
		if !c.published || !appActive(c.Status) || !slices.Contains(c.Scopes, logsWrite) {
			c.LogAttribution = nil
		}
	}
	return connections, nil
}

// AllowLogAttribution records consent on the active write grant and returns its ID for the audit log.
func (s *Service) AllowLogAttribution(ctx postgres.TxContext, userID, appID uuid.UUID) (uuid.UUID, error) {
	id, found, err := s.repository.allowLogAttribution(ctx, userID, appID)
	if err != nil {
		return uuid.Nil, err
	}
	if !found {
		return uuid.Nil, errx.NewNotFoundError("connection not found")
	}
	return id, nil
}

// RemoveConnection ends the user's grant to the app and every token in it. A grant that is not active is not found.
func (s *Service) RemoveConnection(
	ctx postgres.TxContext,
	userID, appID uuid.UUID,
	at time.Time,
) (RevokedGrant, error) {
	grant, found, err := s.repository.lockGrant(ctx, userID, appID)
	if err != nil {
		return RevokedGrant{}, err
	}
	if !found || !grant.active {
		return RevokedGrant{}, errx.NewNotFoundError("connection not found")
	}

	if err := s.repository.revokeGrant(ctx, grant.id, at); err != nil {
		return RevokedGrant{}, err
	}
	return RevokedGrant{ID: grant.id, UserID: userID, AppID: appID, Revoked: true}, nil
}

// EndUserGrants ends every active grant of the user and every token in them, whether or not oauth-apps is on, as a
// password recovery must. Revoking the grants first takes their locks in the order every grant writer uses and waits
// out any writer issuing tokens in them, so the token statement that follows sees and revokes their tokens too.
func (s *Service) EndUserGrants(ctx postgres.TxContext, userID uuid.UUID, at time.Time) ([]EndedGrant, error) {
	ended, err := s.repository.revokeUserGrants(ctx, userID, at)
	if err != nil {
		return nil, err
	}
	return ended, s.repository.revokeUserTokens(ctx, userID, at)
}

func effectiveScopes(granted, allowed []Scope) []Scope {
	return slices.DeleteFunc(slices.Clone(granted), func(scope Scope) bool { return !slices.Contains(allowed, scope) })
}
