package api

import (
	"context"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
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

// UserRename is an administrator's change of a user's display name, with an optional reason for the audit log.
type UserRename struct {
	UserID      uuid.UUID
	DisplayName string
	Reason      string
}

// RenameUser sets a user's display name under the rules of a name the user sets, and records the old and new name
// in a rename_user audit event with the administrator as the actor. The current name changes and records nothing.
// A user whose deletion is filed or complete is refused.
func (a *Application) RenameUser(ctx context.Context, rename UserRename) error {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return err
	}

	adminID, err := requestidentity.RequireActorID(ctx)
	if err != nil {
		return err
	}
	name, err := identity.ParseDisplayName(rename.DisplayName)
	if err != nil {
		return err
	}
	reason := strings.TrimSpace(rename.Reason)
	if utf8.RuneCountInString(reason) > 1000 {
		return errx.NewInvalidInputError("reason must be at most 1000 characters")
	}
	if !utf8.ValidString(reason) || strings.ContainsRune(reason, 0) {
		return errx.NewInvalidInputError("reason must be valid UTF-8 without a NUL character")
	}

	return postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		if err := a.profile.LockUser(ctx, rename.UserID); err != nil {
			return err
		}
		names, err := a.profile.DisplayNames(ctx, []uuid.UUID{rename.UserID})
		if err != nil {
			return err
		}
		previous := names[rename.UserID]
		if previous == name.String() {
			return nil
		}
		if err := a.identity.RenameUser(ctx, rename.UserID, name); err != nil {
			return err
		}
		return a.audit.Record(ctx, audit.Event{
			ActorID:     adminID,
			Subject:     &rename.UserID,
			Action:      "rename_user",
			Metadata:    map[string]any{"old_display_name": previous, "new_display_name": name.String()},
			Description: reason,
		})
	})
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
