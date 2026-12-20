package oauth

import (
	"cmp"
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

// TokenResult answers a token request. Refusal is an OAuth error to send once the transaction commits, so what a
// refused request revoked stays revoked. Reused is the grant a reused refresh token ended, for the audit log.
type TokenResult struct {
	Tokens  Tokens
	Refusal error
	Reused  *EndedGrant
}

// EndedGrant is a grant a token request, revocation or password recovery ended.
type EndedGrant struct {
	GrantID, UserID, AppID uuid.UUID
}

type issuedToken struct {
	id, grantID, lineageID uuid.UUID
	kind, secret           string
	scopes                 []Scope
	createdAt, expiresAt   time.Time
}

// AuthenticateClient finds the app a token request names and checks its secret in constant time. Every failure is
// invalid_client; the returned Client still names the app's owner when the request named an app, so the caller can
// hide the endpoint from that owner first.
func (s *Service) AuthenticateClient(ctx context.Context, credentials ClientCredentials) (Client, error) {
	presented, parseErr := parseClient(credentials)
	if presented.id == "" || !readable(presented.id) {
		return Client{}, cmp.Or[error](parseErr, errInvalidClient)
	}
	row, found, err := s.repository.findClient(ctx, presented.id)
	if err != nil || !found {
		return Client{}, cmp.Or[error](err, errInvalidClient)
	}

	owner := Client{ownerID: row.ownerID}
	switch {
	case parseErr != nil:
		return owner, parseErr
	case !secretMatches(presented.secret, row.secretHash) || !appActive(row.status):
		return owner, errInvalidClient
	}
	return Client{appID: row.appID, ownerID: row.ownerID, scopes: row.scopes}, nil
}

// Token answers a token request from the client AuthenticateClient returned.
func (s *Service) Token(ctx postgres.TxContext, client Client, request TokenRequest) (TokenResult, error) {
	switch {
	case client.appID == uuid.Nil:
		return TokenResult{}, errInvalidClient
	case request.Ambiguous:
		return TokenResult{}, invalidRequest("parameters must appear once, in the form body")
	case request.GrantType == "authorization_code":
		return s.exchangeCode(ctx, client, request)
	case request.GrantType == "refresh_token":
		return s.refresh(ctx, client, request)
	case request.GrantType == DeviceGrantType:
		return s.redeemDevice(ctx, client, request)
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
		return TokenResult{}, cmp.Or[error](err, errInvalidGrant)
	}
	grant, err := s.repository.lockGrantByID(ctx, code.grantID)
	if err != nil {
		return TokenResult{}, err
	}
	code, found, err = s.repository.findAuthorizationCode(ctx, hash)
	if err != nil || !found {
		return TokenResult{}, cmp.Or[error](err, errInvalidGrant)
	}

	now := timex.Now(ctx)
	switch {
	case grant.appID != client.appID || code.redirectURI != request.RedirectURI ||
		!verifierMatches(request.CodeVerifier, code.challenge):
		return TokenResult{}, errInvalidGrant
	case code.usedAt != nil:
		err := s.repository.revokeLineage(ctx, code.grantID, code.lineageID, nil, now)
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
	accessSecret, err := randomText(32)
	if err != nil {
		return Tokens{}, err
	}
	refreshSecret, err := randomText(32)
	if err != nil {
		return Tokens{}, err
	}
	access := issuedToken{
		id: uuidx.New(ctx), grantID: grantID, lineageID: lineageID, kind: "access",
		secret: accessTokenPrefix + accessSecret, scopes: scopes,
		createdAt: now, expiresAt: now.Add(accessTokenLifetime),
	}
	refresh := access
	refresh.id, refresh.kind = uuidx.New(ctx), "refresh"
	refresh.secret, refresh.expiresAt = refreshTokenPrefix+refreshSecret, now.Add(refreshTokenIdleLifetime)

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
	}, nil
}
