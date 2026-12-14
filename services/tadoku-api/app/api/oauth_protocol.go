package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	requestidentity "github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
)

type (
	OAuthClientCredentials = oauth.ClientCredentials
	OAuthTokenRequest      = oauth.TokenRequest
	OAuthTokens            = oauth.Tokens
)

// OAuthToken answers the token endpoint. It answers 404 while oauth-apps is off for the app's owner, or for a guest
// when the request names no app, before it reports anything about the request. A failure to look the app up is a
// server error, not a 404.
func (a *Application) OAuthToken(
	ctx context.Context,
	credentials OAuthClientCredentials,
	request OAuthTokenRequest,
) (OAuthTokens, error) {
	client, err := a.oauth.AuthenticateClient(ctx, credentials)
	if _, _, protocol := errx.Code(err); err != nil && !protocol {
		return OAuthTokens{}, err
	}
	if !a.featureFlags.Boolean(ctx, featureflags.OauthApps, requestidentity.Account(client.OwnerID())) {
		return OAuthTokens{}, errx.NewNotFoundError("not found")
	}
	if err != nil {
		return OAuthTokens{}, err
	}

	var result oauth.TokenResult
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		var err error
		result, err = a.oauth.Token(ctx, client, request)
		return err
	})
	if err != nil {
		return OAuthTokens{}, err
	}
	return result.Tokens, result.Refusal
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
