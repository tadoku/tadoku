package oauth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

const accessTokenPrefix = "tdk_oat_"

const grantUseResolution = time.Minute

type Service struct {
	repository *Repository
	throttle   *Throttle
}

// NewService takes a nil throttle where nothing charges requests, as in the development token command.
func NewService(repository *Repository, throttle *Throttle) *Service {
	return &Service{repository: repository, throttle: throttle}
}

// ChargeRequest counts one API request against its token's budget of 60 a minute, then its app's budget of 600 a
// minute across all of the app's users. A request over its token's budget leaves the app's untouched.
func (s *Service) ChargeRequest(ctx context.Context, tokenID, appID uuid.UUID) error {
	throttled, wait, err := s.throttle.charge(ctx,
		budget{name: "token:" + tokenID.String(), limit: 60, window: time.Minute},
		budget{name: "app:" + appID.String(), limit: 600, window: time.Minute},
	)
	if err != nil {
		return err
	}
	if throttled {
		return errx.NewThrottledErrorAfter("rate limit reached", wait)
	}
	return nil
}

// ChargeLogWrite counts one log write against its user's budget of 60 an hour across all of the user's apps.
func (s *Service) ChargeLogWrite(ctx context.Context, userID uuid.UUID) error {
	throttled, wait, err := s.throttle.charge(ctx,
		budget{name: "user:" + userID.String() + ":log-writes", limit: 60, window: time.Hour},
	)
	if err != nil {
		return err
	}
	if throttled {
		return errx.NewThrottledErrorAfter("log write limit reached", wait)
	}
	return nil
}

// IssueDevelopmentToken publishes nothing itself: show Secret only after the transaction commits.
func (s *Service) IssueDevelopmentToken(
	ctx postgres.TxContext,
	request DevelopmentToken,
	at time.Time,
) (IssuedToken, error) {
	scopes, err := parseScopes(request.Scopes)
	if err != nil {
		return IssuedToken{}, err
	}
	issued := IssuedToken{Scopes: scopes, ExpiresAt: at.Add(accessTokenLifetime)}

	allowed := scopes
	if request.App == nil {
		issued.AppID = uuidx.New(ctx)
		clientIDSuffix, err := randomText(16)
		if err != nil {
			return IssuedToken{}, err
		}
		clientID := "tdk_app_dev_" + clientIDSuffix
		err = s.repository.insertDevelopmentApp(ctx, issued.AppID, request.UserID, clientID, scopes, at)
		if err != nil {
			return IssuedToken{}, err
		}
	} else {
		issued.AppID = *request.App
		var found bool
		allowed, found, err = s.repository.findLiveAppScopes(ctx, issued.AppID)
		if err != nil {
			return IssuedToken{}, err
		}
		if !found {
			return IssuedToken{}, errx.NewNotFoundError("app not found, suspended or rejected")
		}
		for _, scope := range scopes {
			if !slices.Contains(allowed, scope) {
				return IssuedToken{}, errx.NewInvalidInputError("scope must be one the app allows")
			}
		}
	}

	grantID, err := s.grant(ctx, request.UserID, issued.AppID, scopes, allowed, at)
	if err != nil {
		return IssuedToken{}, err
	}

	secret, err := randomText(32)
	if err != nil {
		return IssuedToken{}, err
	}
	issued.ID, issued.GrantID, issued.Secret = uuidx.New(ctx), grantID, accessTokenPrefix+secret
	err = s.repository.insertAccessToken(ctx, issued, uuidx.New(ctx), tokenHash(issued.Secret), at)
	if err != nil {
		return IssuedToken{}, err
	}

	return issued, nil
}

// Authenticate finds the live access token raw names and records the use on its grant, at most once a
// grantUseResolution so a busy app does not write on every request; found is false for anything else. A token of a
// suspended app is found, so its requests can be refused as such, but records no use.
func (s *Service) Authenticate(ctx context.Context, raw string, at time.Time) (AccessToken, bool, error) {
	if !strings.HasPrefix(raw, accessTokenPrefix) {
		return AccessToken{}, false, nil
	}

	live, found, err := s.repository.findLiveAccessToken(ctx, tokenHash(raw), at)
	if err != nil || !found {
		return AccessToken{}, false, err
	}

	token := live.token
	token.Scopes = effectiveScopes(effectiveScopes(token.Scopes, live.grantScopes), live.appScopes)
	if token.Suspended {
		return token, true, nil
	}
	if err := s.repository.touchGrant(ctx, live.grantID, at, at.Add(-grantUseResolution)); err != nil {
		return AccessToken{}, false, err
	}
	return token, true, nil
}

// RevokeDevelopmentToken ends the token's whole grant, as revoking any token of a grant does.
func (s *Service) RevokeDevelopmentToken(
	ctx postgres.TxContext,
	tokenID uuid.UUID,
	at time.Time,
) (RevokedGrant, error) {
	grant, active, found, err := s.repository.lockTokenGrant(ctx, tokenID)
	if err != nil {
		return RevokedGrant{}, err
	}
	if !found {
		return RevokedGrant{}, errx.NewNotFoundError("access token not found")
	}
	if !active {
		return grant, nil
	}

	if err := s.repository.revokeGrant(ctx, grant.ID, at); err != nil {
		return RevokedGrant{}, err
	}

	grant.Revoked = true
	return grant, nil
}

// grant returns the user's active grant for the app, widened to the request's scopes and narrowed to the ones the app
// still allows. A revoked grant is replaced with a new one, so tokens issued before the revocation never belong to a
// live grant.
func (s *Service) grant(
	ctx postgres.TxContext,
	userID, appID uuid.UUID,
	requested, allowed []Scope,
	at time.Time,
) (uuid.UUID, error) {
	existing, found, err := s.repository.lockGrant(ctx, userID, appID)
	if err != nil {
		return uuid.Nil, err
	}

	if found && existing.active {
		scopes := slices.DeleteFunc(existing.scopes, func(scope Scope) bool { return !slices.Contains(allowed, scope) })
		for _, scope := range requested {
			if !slices.Contains(scopes, scope) {
				scopes = append(scopes, scope)
			}
		}
		slices.Sort(scopes)
		return existing.id, s.repository.updateGrantScopes(ctx, existing.id, scopes)
	}

	if found {
		if err := s.repository.deleteGrant(ctx, existing.id); err != nil {
			return uuid.Nil, err
		}
	}

	id := uuidx.New(ctx)
	return id, s.repository.insertGrant(ctx, id, userID, appID, requested, at)
}

func randomText(bytes int) (string, error) {
	secret := make([]byte, bytes)
	if _, err := rand.Read(secret); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(secret), nil
}

func tokenHash(raw string) string {
	hash := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(hash[:])
}

// PurgeExpiredCredentials removes one batch per table for the current tenant. The next pass picks up locked
// rows and any backlog. Keep each lineage's newest refresh token so it can still revoke the grant.
func (s *Service) PurgeExpiredCredentials(ctx context.Context) error {
	const retention = 28 * 24 * time.Hour
	const batchSize = 100

	cutoff := timex.Now(ctx).Add(-retention)
	if err := s.repository.purgeExpiredTokens(ctx, cutoff, batchSize); err != nil {
		return err
	}
	if err := s.repository.purgeExpiredAuthorizationCodes(ctx, cutoff, batchSize); err != nil {
		return err
	}
	return s.repository.purgeExpiredDeviceCodes(ctx, cutoff, batchSize)
}
