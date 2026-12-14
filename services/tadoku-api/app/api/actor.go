package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
)

// Call after RequireAuthenticated; the owner path performs no ban check.
func (a *Application) requireOwnerOrAdmin(ctx context.Context, ownerID uuid.UUID) error {
	if actorID, ok := identity.ActorID(ctx); ok && actorID == ownerID {
		return nil
	}
	return a.roles.RequireAdmin(ctx)
}

// requireLogOwnerOrAdmin is requireOwnerOrAdmin for a log. Through an OAuth access token only the owner may change it,
// and another user's log is not found, so an app never learns that it exists.
func (a *Application) requireLogOwnerOrAdmin(ctx context.Context, ownerID uuid.UUID) error {
	if user := identity.FromContext(ctx); user != nil && user.Token != nil {
		if actorID, ok := identity.ActorID(ctx); ok && actorID == ownerID {
			return nil
		}
		return logs.ErrLogNotFound
	}
	return a.requireOwnerOrAdmin(ctx, ownerID)
}

// creatingApp is the OAuth app a request acts through, or nil for the website.
func creatingApp(user *identity.User) *uuid.UUID {
	if user == nil || user.Token == nil {
		return nil
	}
	appID := user.Token.AppID
	return &appID
}
