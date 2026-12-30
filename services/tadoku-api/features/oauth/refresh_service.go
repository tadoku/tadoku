package oauth

import (
	"cmp"
	"context"
	"errors"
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
		return TokenResult{}, cmp.Or[error](err, errInvalidRefresh)
	}
	grant, err := s.repository.lockGrantByID(ctx, token.grantID)
	if err != nil {
		return TokenResult{}, err
	}
	token, found, err = s.repository.findToken(ctx, hash)
	if err != nil || !found {
		return TokenResult{}, cmp.Or[error](err, errInvalidRefresh)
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

// Revoke ends the grant of a token the client holds (RFC 7009), deciding on the grant's state under its lock: a token
// that has expired or that a rotation ended still ends a live grant. found is false, and nothing changes, for a token
// that is unknown, of a grant that has already ended, or issued to another app.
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
	grant, err := s.repository.lockGrantByID(ctx, token.grantID)
	if errors.Is(err, errGrantEnded) {
		return EndedGrant{}, false, nil
	}
	if err != nil {
		return EndedGrant{}, false, err
	}
	if grant.appID != client.appID || grant.revoked {
		return EndedGrant{}, false, nil
	}
	ended := EndedGrant{GrantID: token.grantID, UserID: grant.userID, AppID: grant.appID}
	return ended, true, s.repository.revokeGrant(ctx, token.grantID, timex.Now(ctx))
}

// ChargeTokenRequest gives device polls their own 30 requests a minute per app and address.
// All other token requests, device authorization and revocation share the original limit.
func (s *Service) ChargeTokenRequest(ctx context.Context, client Client, address, grantType string) error {
	prefix := "token-endpoint:"
	if grantType == DeviceGrantType {
		prefix = "device-poll:"
	}
	throttled, wait, err := s.throttle.charge(ctx,
		budget{name: prefix + client.appID.String() + ":" + address, limit: 30, window: time.Minute},
	)
	if err != nil {
		return err
	}
	if throttled {
		return errx.NewThrottledErrorAfter("token request limit reached", wait)
	}
	return nil
}
