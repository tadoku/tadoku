package oauth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

const accessTokenPrefix = "tdk_oat_"

type Service struct {
	repository *Repository
}

func NewService(repository *Repository) *Service {
	return &Service{repository: repository}
}

// IssueDevelopmentToken publishes nothing itself: show Secret only after the transaction commits.
func (s *Service) IssueDevelopmentToken(
	ctx postgres.TxContext,
	request DevelopmentToken,
	at time.Time,
) (IssuedToken, error) {
	issued := IssuedToken{Scopes: request.Scopes, ExpiresAt: at.Add(accessTokenLifetime)}
	if len(request.Scopes) == 0 {
		return IssuedToken{}, errx.NewInvalidInputError("at least one scope is required")
	}

	if request.App == nil {
		issued.AppID = uuidx.New(ctx)
		clientID := "tdk_app_dev_" + randomText(16)
		err := s.repository.insertApp(
			ctx,
			issued.AppID,
			request.UserID,
			"Development app",
			clientID,
			request.Scopes,
			at,
		)
		if err != nil {
			return IssuedToken{}, err
		}
	} else {
		issued.AppID = *request.App
		allowed, found, err := s.repository.findLiveAppScopes(ctx, issued.AppID)
		if err != nil {
			return IssuedToken{}, err
		}
		if !found {
			return IssuedToken{}, errx.NewNotFoundError("app not found, suspended or rejected")
		}
		for _, scope := range request.Scopes {
			if !slices.Contains(allowed, scope) {
				return IssuedToken{}, errx.NewInvalidInputError("the app does not allow scope " + string(scope))
			}
		}
	}

	grantID, err := s.grant(ctx, request, issued.AppID, at)
	if err != nil {
		return IssuedToken{}, err
	}

	issued.ID, issued.GrantID, issued.Secret = uuidx.New(ctx), grantID, accessTokenPrefix+randomText(32)
	err = s.repository.insertAccessToken(ctx, issued, uuidx.New(ctx), tokenHash(issued.Secret), at)
	if err != nil {
		return IssuedToken{}, err
	}

	return issued, nil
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

// grant returns the user's active grant for the app, widened to the request's scopes. A revoked grant is replaced
// with a new one, so tokens issued before the revocation never belong to a live grant.
func (s *Service) grant(
	ctx postgres.TxContext,
	request DevelopmentToken,
	appID uuid.UUID,
	at time.Time,
) (uuid.UUID, error) {
	existing, found, err := s.repository.lockGrant(ctx, request.UserID, appID)
	if err != nil {
		return uuid.Nil, err
	}

	if found && existing.active {
		scopes := existing.scopes
		for _, scope := range request.Scopes {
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
	return id, s.repository.insertGrant(ctx, id, request.UserID, appID, request.Scopes, at)
}

func randomText(bytes int) string {
	secret := make([]byte, bytes)
	_, _ = rand.Read(secret)
	return base64.RawURLEncoding.EncodeToString(secret)
}

func tokenHash(raw string) string {
	hash := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(hash[:])
}
