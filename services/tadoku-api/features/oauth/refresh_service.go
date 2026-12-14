package oauth

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

var errInvalidRefresh = errx.
	NewInvalidInputError("refresh token is invalid, expired, revoked or issued to another app").
	WithCode("invalid_grant", 0)

// refresh rotates a refresh token. Like exchangeCode it finds the token without a lock, locks the grant and decides
// on a second read. It accepts a token that is not revoked and was never used, or was first used less than 30 seconds
// ago, so a retried request succeeds: it revokes every other token of the lineage and issues the next pair. Any other
// token of the grant is a reuse and ends the whole grant. A token of another app fails before it is used.
func (s *Service) refresh(ctx postgres.TxContext, client Client, request TokenRequest) (TokenResult, error) {
	if request.RefreshToken == "" {
		return TokenResult{}, invalidRequest("refresh_token is required")
	}
	hash := tokenHash(request.RefreshToken)
	token, found, err := s.repository.findToken(ctx, hash)
	if err != nil || !found || !token.refresh {
		return TokenResult{}, firstError(err, errInvalidRefresh)
	}
	grant, found, err := s.repository.lockGrantByID(ctx, token.grantID)
	if err != nil || !found {
		return TokenResult{}, firstError(err, errInvalidRefresh)
	}
	token, found, err = s.repository.findToken(ctx, hash)
	if err != nil || !found {
		return TokenResult{}, firstError(err, errInvalidRefresh)
	}

	now := timex.Now(ctx)
	switch {
	case grant.appID != client.appID || grant.revoked || !appActive(grant.appStatus) || !now.Before(token.expiresAt):
		return TokenResult{}, errInvalidRefresh
	case token.revokedAt != nil || token.usedAt != nil && !now.Before(token.usedAt.Add(refreshGrace)):
		ended := EndedGrant{GrantID: token.grantID, UserID: grant.userID, AppID: grant.appID}
		err := s.repository.revokeGrant(ctx, token.grantID, now)
		return TokenResult{Refusal: errInvalidRefresh, Reused: &ended}, err
	}

	scopes := effectiveScopes(effectiveScopes(token.scopes, grant.scopes), grant.appScopes)
	if request.Scope != "" {
		requested, failure := requestedScopes(request.Scope, scopes)
		if failure != "" {
			return TokenResult{}, errx.NewInvalidInputError("scope must be within the refresh token's scopes").
				WithCode("invalid_scope", 0)
		}
		scopes = requested
	}
	if len(scopes) == 0 {
		return TokenResult{}, errInvalidRefresh
	}
	if err := s.repository.revokeLineage(ctx, token.grantID, token.lineageID, &token.id, now); err != nil {
		return TokenResult{}, err
	}
	if err := s.repository.useRefreshToken(ctx, token.grantID, token.id, now); err != nil {
		return TokenResult{}, err
	}
	tokens, err := s.issueTokens(ctx, token.grantID, token.lineageID, scopes, now)
	return TokenResult{Tokens: tokens}, err
}

// Revoke ends the grant of a token the client holds (RFC 7009). found is false, and nothing changes, for a token
// that is unknown, expired, already revoked or issued to another app.
func (s *Service) Revoke(ctx postgres.TxContext, client Client, request RevokeRequest) (EndedGrant, bool, error) {
	switch {
	case client.appID == uuid.Nil:
		return EndedGrant{}, false, errInvalidClient
	case request.Ambiguous:
		return EndedGrant{}, false, invalidRequest("parameters must appear once, in the form body")
	case request.Token == "":
		return EndedGrant{}, false, invalidRequest("token is required")
	}
	hash := tokenHash(request.Token)
	token, found, err := s.repository.findToken(ctx, hash)
	if err != nil || !found {
		return EndedGrant{}, false, err
	}
	grant, found, err := s.repository.lockGrantByID(ctx, token.grantID)
	if err != nil || !found {
		return EndedGrant{}, false, err
	}
	token, found, err = s.repository.findToken(ctx, hash)
	if err != nil || !found {
		return EndedGrant{}, false, err
	}

	now := timex.Now(ctx)
	if grant.appID != client.appID || grant.revoked || token.revokedAt != nil || !now.Before(token.expiresAt) {
		return EndedGrant{}, false, nil
	}
	ended := EndedGrant{GrantID: token.grantID, UserID: grant.userID, AppID: grant.appID}
	return ended, true, s.repository.revokeGrant(ctx, token.grantID, now)
}

// ChargeTokenRequest counts one token or revocation request against the client's 30 a minute from address.
func (s *Service) ChargeTokenRequest(ctx context.Context, client Client, address string) error {
	throttled, wait, err := s.throttle.charge(ctx,
		budget{name: "token-endpoint:" + client.appID.String() + ":" + address, limit: 30, window: time.Minute},
	)
	if err != nil {
		return err
	}
	if throttled {
		return errx.NewThrottledErrorAfter("token request limit reached", wait)
	}
	return nil
}
