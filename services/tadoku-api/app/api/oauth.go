package api

import (
	"context"
	"slices"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type OAuthAccessToken = oauth.AccessToken

var ErrInsufficientScope = errx.NewForbiddenError("insufficient_scope")

// OAuthCheckToken answers Oathkeeper's bearer_token callback; found is false for a token that is unknown, expired,
// revoked or whose grant or app has ended.
func (a *Application) OAuthCheckToken(ctx context.Context, branch, token string) (OAuthAccessToken, bool, error) {
	ctx, err := a.callbackTenant(ctx, branch)
	if err != nil {
		return OAuthAccessToken{}, false, err
	}
	return a.oauth.Authenticate(ctx, token, timex.Now(ctx))
}

// AdmitAccessToken lets a request with an access token reach a /api/v1 operation that needs one of anyOf, or any
// token when anyOf is empty. It refuses a request without a token, hides the API while oauth-apps is off for the
// token's user and charges the rate limits.
func (a *Application) AdmitAccessToken(ctx context.Context, anyOf []string) error {
	user := identity.FromContext(ctx)
	if user == nil || user.Token == nil {
		return errx.NewUnauthorizedError("access token required")
	}
	if err := a.requireFeature(ctx, featureflags.OauthApps); err != nil {
		return err
	}
	if err := a.oauth.ChargeRequest(ctx, user.Token.ID, user.Token.AppID); err != nil {
		return err
	}
	if len(anyOf) > 0 && !slices.ContainsFunc(anyOf, func(scope string) bool {
		return slices.Contains(user.Token.Scopes, scope)
	}) {
		return ErrInsufficientScope
	}
	return nil
}

// requireFeature hides an operation behind flag: while it is off for the caller, the operation does not exist.
func (a *Application) requireFeature(ctx context.Context, flag featureflags.BooleanFlag) error {
	var actor identity.Actor
	if user := identity.FromContext(ctx); user != nil {
		actor = user.Actor
	}
	if !a.featureFlags.Boolean(ctx, flag, actor) {
		return errx.NewNotFoundError("not found")
	}
	return nil
}

// Me returns the caller's ID and display name.
func (a *Application) Me(ctx context.Context) (uuid.UUID, string, error) {
	userID, err := identity.RequireActorID(ctx)
	if err != nil {
		return uuid.Nil, "", err
	}
	names, err := a.profile.DisplayNames(ctx, []uuid.UUID{userID})
	if err != nil {
		return uuid.Nil, "", err
	}
	return userID, names[userID], nil
}
