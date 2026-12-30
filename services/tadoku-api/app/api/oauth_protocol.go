package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	requestidentity "github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type (
	OAuthClientCredentials = oauth.ClientCredentials
	OAuthTokenRequest      = oauth.TokenRequest
	OAuthRevokeRequest     = oauth.RevokeRequest
	OAuthTokens            = oauth.Tokens
	OAuthDeviceRequest     = oauth.DeviceRequest
	OAuthDevice            = oauth.DeviceAuthorization
)

const OAuthDeviceGrantType = oauth.DeviceGrantType

// OAuthToken answers the token endpoint for a client at address. It answers 404 while oauth-apps is off for the app's
// owner, or for a guest when the request names no app, before it reports anything about the request. A failure to
// look the app up is a server error, not a 404.
func (a *Application) OAuthToken(
	ctx context.Context,
	credentials OAuthClientCredentials,
	request OAuthTokenRequest,
	address string,
) (OAuthTokens, error) {
	client, err := a.oauthClient(ctx, credentials, address, request.GrantType)
	if err != nil {
		return OAuthTokens{}, err
	}

	var result oauth.TokenResult
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		var err error
		result, err = a.oauth.Token(ctx, client, request)
		if err != nil || result.Reused == nil {
			return err
		}
		return a.recordEndedGrant(ctx, *result.Reused, "refresh_token_reuse")
	})
	if err != nil {
		return OAuthTokens{}, err
	}
	return result.Tokens, result.Refusal
}

// OAuthDeviceAuthorization starts a device sign-in for a client at address, hidden like OAuthToken.
func (a *Application) OAuthDeviceAuthorization(
	ctx context.Context,
	credentials OAuthClientCredentials,
	request OAuthDeviceRequest,
	address string,
) (OAuthDevice, error) {
	client, err := a.oauthClient(ctx, credentials, address, "")
	if err != nil {
		return OAuthDevice{}, err
	}
	issuer, err := a.identity.AccountOrigin(ctx)
	if err != nil {
		return OAuthDevice{}, err
	}
	return a.oauth.AuthorizeDevice(ctx, client, request, issuer, timex.Now(ctx))
}

// OAuthRevoke answers the revocation endpoint for a client at address, hidden like OAuthToken.
func (a *Application) OAuthRevoke(
	ctx context.Context,
	credentials OAuthClientCredentials,
	request OAuthRevokeRequest,
	address string,
) error {
	client, err := a.oauthClient(ctx, credentials, address, "")
	if err != nil {
		return err
	}
	return postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		ended, found, err := a.oauth.Revoke(ctx, client, request)
		if err != nil || !found {
			return err
		}
		return a.recordEndedGrant(ctx, ended, "revocation_endpoint")
	})
}

// oauthClient authenticates the client and charges its rate limit after the oauth-apps check.
// Device authorization and revocation have no grant type.
func (a *Application) oauthClient(
	ctx context.Context,
	credentials OAuthClientCredentials,
	address, grantType string,
) (oauth.Client, error) {
	client, err := a.oauth.AuthenticateClient(ctx, credentials)
	if _, _, protocol := errx.Code(err); err != nil && !protocol {
		return oauth.Client{}, err
	}
	if !a.featureFlags.Boolean(ctx, featureflags.OauthApps, requestidentity.Account(client.OwnerID())) {
		return oauth.Client{}, errx.NewNotFoundError("not found")
	}
	if err != nil {
		return oauth.Client{}, err
	}
	return client, a.oauth.ChargeTokenRequest(ctx, client, address, grantType)
}

func (a *Application) recordEndedGrant(ctx postgres.TxContext, ended oauth.EndedGrant, source string) error {
	return a.audit.Record(ctx, audit.Event{
		ActorID: ended.UserID,
		Subject: &ended.UserID,
		Action:  "revoke_oauth_grant",
		Metadata: map[string]any{
			"app_id":   ended.AppID,
			"grant_id": ended.GrantID,
			"source":   source,
		},
	})
}

// OAuthIssuer is the tenant's issuer for the RFC 8414 metadata document. The document stays open while oauth-apps
// hides the rest of the protocol: it names no user or app.
func (a *Application) OAuthIssuer(ctx context.Context) (string, error) {
	return a.identity.AccountOrigin(ctx)
}

// AdmitOAuthProtocol answers 404 for a request the token endpoint could not read while oauth-apps is off for a
// guest, so a hidden endpoint reveals nothing about its input.
func (a *Application) AdmitOAuthProtocol(ctx context.Context) error {
	if !a.featureFlags.Boolean(ctx, featureflags.OauthApps, requestidentity.Account(uuid.Nil)) {
		return errx.NewNotFoundError("not found")
	}
	return nil
}
