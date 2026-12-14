package oauth

import (
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

type Scope string

const (
	profileRead Scope = "profile:read"
	logsRead    Scope = "logs:read"
	logsWrite   Scope = "logs:write"
)

const accessTokenLifetime = time.Hour

// parseScopes accepts the scopes Tadoku issues, each at most once, and returns them sorted.
func parseScopes(raw []string) ([]Scope, error) {
	if len(raw) == 0 {
		return nil, errx.NewInvalidInputError("at least one scope is required")
	}

	scopes := make([]Scope, 0, len(raw))
	for _, value := range raw {
		scope := Scope(value)
		if scope != profileRead && scope != logsRead && scope != logsWrite {
			return nil, errx.NewInvalidInputError("scope must be profile:read, logs:read or logs:write")
		}
		if slices.Contains(scopes, scope) {
			return nil, errx.NewInvalidInputError("each scope may appear only once")
		}
		scopes = append(scopes, scope)
	}

	slices.Sort(scopes)
	return scopes, nil
}

// DevelopmentToken asks for an access token for UserID with the named scopes. Without an App, the token gets a new
// app that UserID owns with exactly those scopes; an App must allow every one of them.
type DevelopmentToken struct {
	UserID uuid.UUID
	App    *uuid.UUID
	Scopes []string
}

type IssuedToken struct {
	ID        uuid.UUID
	AppID     uuid.UUID
	GrantID   uuid.UUID
	Scopes    []Scope
	ExpiresAt time.Time
	Secret    string
}

// RevokedGrant is the grant a revocation ended. Revoked is false when the grant had already ended.
type RevokedGrant struct {
	ID      uuid.UUID
	UserID  uuid.UUID
	AppID   uuid.UUID
	Revoked bool
}

// AccessToken is a live access token. Scopes are those it may use now: the ones it was issued with that its grant
// and its app still allow.
type AccessToken struct {
	ID     uuid.UUID
	UserID uuid.UUID
	AppID  uuid.UUID
	Scopes []Scope
}
