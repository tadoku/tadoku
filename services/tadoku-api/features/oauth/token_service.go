package oauth

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

// TokenResult answers a token request. Refusal is an OAuth error to send once the transaction commits, so what a
// refused request revoked stays revoked.
type TokenResult struct {
	Tokens  Tokens
	Refusal error
}

type issuedToken struct {
	id, grantID, lineageID uuid.UUID
	kind, secret           string
	scopes                 []Scope
	createdAt, expiresAt   time.Time
}

// AuthenticateClient finds the app a token request names and checks its secret in constant time. found is false
// when the request names no app, so the caller can treat it as anonymous; every other failure is invalid_client.
func (s *Service) AuthenticateClient(ctx context.Context, credentials ClientCredentials) (Client, bool, error) {
	presented, parseErr := parseClient(credentials)
	if presented.id == "" {
		return Client{Basic: presented.basic}, false, firstError(parseErr, errInvalidClient)
	}
	row, found, err := s.repository.findClient(ctx, presented.id)
	if err != nil || !found {
		return Client{Basic: presented.basic}, false, firstError(err, errInvalidClient)
	}

	authenticated := Client{AppID: row.appID, OwnerID: row.ownerID, Basic: presented.basic}
	switch {
	case parseErr != nil:
		return authenticated, true, parseErr
	case !secretMatches(presented.secret, row.secretHash) || !appActive(row.status):
		return authenticated, true, errInvalidClient
	}
	return authenticated, true, nil
}

// Token answers a token request from an authenticated client.
func (s *Service) Token(ctx postgres.TxContext, client Client, request TokenRequest) (TokenResult, error) {
	switch {
	case request.Ambiguous:
		return TokenResult{}, invalidRequest("parameters must appear once, in the form body")
	case request.GrantType == "authorization_code":
		return s.exchangeCode(ctx, client, request)
	case request.GrantType == "":
		return TokenResult{}, invalidRequest("grant_type is required")
	}
	return TokenResult{}, errx.NewInvalidInputError("grant_type is not supported").WithCode("unsupported_grant_type", 0)
}

// exchangeCode redeems an authorization code. It reads the code without a lock to find its grant, locks the grant,
// reads the code again and decides on that read. A request that does not match the code's app, redirect URI and
// challenge fails before it uses the code; presenting a used code revokes the tokens it issued.
func (s *Service) exchangeCode(ctx postgres.TxContext, client Client, request TokenRequest) (TokenResult, error) {
	if err := checkCodeExchange(request); err != nil {
		return TokenResult{}, err
	}
	hash := tokenHash(request.Code)
	code, found, err := s.repository.findAuthorizationCode(ctx, hash)
	if err != nil || !found {
		return TokenResult{}, firstError(err, errInvalidGrant)
	}
	grant, err := s.repository.lockCodeGrant(ctx, code.grantID)
	if err != nil {
		return TokenResult{}, err
	}
	code, found, err = s.repository.findAuthorizationCode(ctx, hash)
	if err != nil || !found {
		return TokenResult{}, firstError(err, errInvalidGrant)
	}

	now := timex.Now(ctx)
	switch {
	case grant.appID != client.AppID || code.redirectURI != request.RedirectURI ||
		!verifierMatches(request.CodeVerifier, code.challenge):
		return TokenResult{}, errInvalidGrant
	case code.usedAt != nil:
		err := s.repository.revokeLineage(ctx, code.grantID, code.lineageID, now)
		return TokenResult{Refusal: errInvalidGrant}, err
	case !now.Before(code.expiresAt) || grant.revoked || !appActive(grant.appStatus):
		return TokenResult{}, errInvalidGrant
	}

	scopes := effectiveScopes(effectiveScopes(code.scopes, grant.scopes), grant.appScopes)
	if len(scopes) == 0 {
		return TokenResult{}, errInvalidGrant
	}
	lineageID := uuidx.New(ctx)
	if err := s.repository.useAuthorizationCode(ctx, hash, lineageID, now); err != nil {
		return TokenResult{}, err
	}
	tokens, err := s.issueTokens(ctx, code.grantID, lineageID, scopes, now)
	return TokenResult{Tokens: tokens}, err
}

func (s *Service) issueTokens(
	ctx postgres.TxContext,
	grantID, lineageID uuid.UUID,
	scopes []Scope,
	now time.Time,
) (Tokens, error) {
	access := issuedToken{
		id: uuidx.New(ctx), grantID: grantID, lineageID: lineageID, kind: "access",
		secret: accessTokenPrefix + randomText(32), scopes: scopes,
		createdAt: now, expiresAt: now.Add(accessTokenLifetime),
	}
	refresh := access
	refresh.id, refresh.kind = uuidx.New(ctx), "refresh"
	refresh.secret, refresh.expiresAt = refreshTokenPrefix+randomText(32), now.Add(refreshTokenIdleLifetime)

	for _, token := range []issuedToken{access, refresh} {
		if err := s.repository.insertToken(ctx, token); err != nil {
			return Tokens{}, err
		}
	}
	return Tokens{
		AccessToken:  access.secret,
		RefreshToken: refresh.secret,
		ExpiresIn:    int(accessTokenLifetime / time.Second),
		Scopes:       scopes,
		GrantID:      grantID,
	}, nil
}

func firstError(err, fallback error) error {
	if err != nil {
		return err
	}
	return fallback
}
