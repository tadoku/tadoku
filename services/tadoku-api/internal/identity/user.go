package identity

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

// Actor is a guest or a signed-in account. The zero Actor is a guest.
type Actor struct {
	accountID uuid.UUID
}

// Account returns a guest for uuid.Nil.
func Account(id uuid.UUID) Actor {
	return Actor{accountID: id}
}

// ParseSubject accepts only a verified JWT subject: guest or a non-nil account UUID.
func ParseSubject(subject string) (Actor, bool) {
	if subject == "guest" {
		return Actor{}, true
	}

	id, err := uuid.Parse(subject)
	if err != nil || id == uuid.Nil {
		return Actor{}, false
	}
	return Account(id), true
}

func (a Actor) AccountID() (uuid.UUID, bool) {
	return a.accountID, a.accountID != uuid.Nil
}

type User struct {
	Actor       Actor
	DisplayName string
	Email       string
	IssuedAt    time.Time
	Token       *AccessToken
}

// AccessToken is the OAuth access token a request authenticated with; User.Token is nil for a browser session.
// Scopes are the ones the token may use now, which only /api/v1 operations accept.
type AccessToken struct {
	ID     uuid.UUID
	AppID  uuid.UUID
	Scopes []string
}

type userKey struct{}

func WithUser(ctx context.Context, user *User) context.Context {
	return context.WithValue(ctx, userKey{}, user)
}

func FromContext(ctx context.Context) *User {
	user, _ := ctx.Value(userKey{}).(*User)
	return user
}

func ActorID(ctx context.Context) (uuid.UUID, bool) {
	user := FromContext(ctx)
	if user == nil {
		return uuid.Nil, false
	}
	return user.Actor.AccountID()
}

func RequireActorID(ctx context.Context) (uuid.UUID, error) {
	userID, ok := ActorID(ctx)
	if !ok {
		return uuid.Nil, errx.NewUnauthorizedError("unauthorized")
	}
	return userID, nil
}
