package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	requestidentity "github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (a *Application) ListUsers(ctx context.Context, page paging.Page, query string) (*profile.UserList, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	return a.profile.ListUsers(ctx, page, query, a.roleNames)
}

type FoundUser = profile.FoundUser
type ActiveUser = profile.User
type DeletedUser = profile.DeletedUser

func (a *Application) FindUser(ctx context.Context, userID uuid.UUID) (FoundUser, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	return a.profile.FindUser(ctx, userID, a.roleNames)
}

func (a *Application) ListUserSignIns(
	ctx context.Context,
	query identity.ListSignIns,
) (identity.SignInPage, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return identity.SignInPage{}, err
	}

	if err := a.profile.RequireUser(ctx, query.UserID); err != nil {
		return identity.SignInPage{}, err
	}
	return a.identity.ListSignIns(ctx, query)
}

type AuditEventsParameters = audit.UserEventsParameters
type AuditCategory = audit.Category
type AuditEventUser = audit.User

func (a *Application) ListUserAuditEvents(
	ctx context.Context,
	parameters AuditEventsParameters,
) (*audit.UserEventList, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	if err := a.profile.RequireUser(ctx, parameters.UserID); err != nil {
		return nil, err
	}
	return a.audit.ListUserEvents(ctx, parameters)
}

func (a *Application) roleNames(ctx context.Context, userIDs []uuid.UUID) (map[uuid.UUID]string, error) {
	roles, err := a.roles.UserRoles(ctx, userIDs)
	if err != nil {
		return nil, err
	}

	names := make(map[uuid.UUID]string, len(roles))
	for userID, role := range roles {
		names[userID] = string(role)
	}
	return names, nil
}

func (a *Application) FindProfile(ctx context.Context, userID uuid.UUID) (*profile.PublicProfile, error) {
	return a.profile.FindProfile(ctx, userID)
}

func (a *Application) FindAvatar(ctx context.Context, userID uuid.UUID) (profile.Avatar, error) {
	return a.avatars.Find(ctx, userID)
}

func (a *Application) RefreshOwnAvatar(ctx context.Context) error {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return err
	}

	actorID, err := requestidentity.RequireActorID(ctx)
	if err != nil {
		return err
	}

	return a.avatars.Refresh(ctx, actorID)
}
