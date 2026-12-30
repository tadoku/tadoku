package authz

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	requestidentity "github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
)

type Service struct {
	roles *Roles
	users *identity.ReadService
}

func NewService(roles *Roles, users *identity.ReadService) *Service {
	return &Service{roles: roles, users: users}
}

func (s *Service) ProxyAdminCheck(ctx context.Context, subject uuid.UUID) (bool, error) {
	if subject == uuid.Nil {
		return false, errx.NewInvalidInputError("subject must be a UUID")
	}

	return s.roles.IsProductionAdmin(ctx, subject.String())
}

func (s *Service) CurrentUserRole(ctx context.Context) (Role, error) {
	if _, ok := requestidentity.ActorID(ctx); !ok {
		return RoleGuest, nil
	}
	if permissions.IsBanned(ctx) {
		return RoleBanned, nil
	}

	admin, err := s.roles.IsAdmin(ctx)
	if err != nil {
		return "", err
	}
	if admin {
		return RoleAdmin, nil
	}
	return RoleUser, nil
}

// PrepareRoleUpdate checks that the target user exists, inside ctx's transaction when it has one, so it sees a
// user that transaction created.
func (s *Service) PrepareRoleUpdate(ctx context.Context, parameters RoleUpdateParameters) (RoleUpdate, error) {
	if err := parameters.Validate(); err != nil {
		return RoleUpdate{}, err
	}

	exists, err := s.users.UserExists(ctx, parameters.UserID)
	if err != nil {
		return RoleUpdate{}, fmt.Errorf("check whether target user exists: %w", err)
	}
	if !exists {
		return RoleUpdate{}, ErrUserNotFound
	}

	return RoleUpdate{userID: parameters.UserID, banned: parameters.Role == RoleBanned}, nil
}

// UpdateRole reports whether the user's ban changed. Hold the user's users row lock.
func (s *Service) UpdateRole(ctx postgres.TxContext, update RoleUpdate) (bool, error) {
	roles, err := s.roles.UserRoles(ctx, []uuid.UUID{update.userID})
	if err != nil {
		return false, errx.NewUnavailableError("fetch target claims", err)
	}
	role := roles[update.userID]
	if role == RoleAdmin {
		return false, ErrAdminRoleProtected
	}
	if (role == RoleBanned) == update.banned {
		return false, nil
	}

	if err := s.roles.SetBanned(ctx, update.userID, update.banned); err != nil {
		return false, fmt.Errorf("update banned role: %w", err)
	}

	return true, nil
}
