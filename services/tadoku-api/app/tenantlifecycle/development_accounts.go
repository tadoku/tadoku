package tenantlifecycle

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/app/permissionmodel"
	"github.com/tadoku/tadoku/services/tadoku-api/features/authz"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/tenantlifecycle"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

// SeedDevelopmentAccounts also makes admin an administrator of the test tenant, in the same transaction and under
// admin's users row lock. It returns authz.ErrBannedUser for a banned admin, and grants nothing to an admin whose
// account is being deleted.
func (app *Application) SeedDevelopmentAccounts(
	ctx context.Context,
	key tenant.TestKey,
	admin identity.DevelopmentAccount,
	members ...identity.DevelopmentAccount,
) error {
	return app.registry(ctx, key, false, func(ctx postgres.TxContext, _ *queries.Queries) error {
		fixtures := append([]identity.DevelopmentAccount{admin}, members...)
		if err := identity.SeedDevelopmentAccounts(ctx, identity.NewRepository(app.pool), key, fixtures); err != nil {
			return err
		}
		err := app.grantAdmin(ctx, admin.ID)
		if errors.Is(err, profile.ErrAccountDeletionInProgress) {
			return nil
		}
		return err
	})
}

// GrantAdmin makes an existing user of a test tenant, such as a production branch tenant, its administrator. Like the
// API's role updates it needs only the runtime role. It returns authz.ErrBannedUser for a banned user and
// profile.ErrAccountDeletionInProgress for an account being deleted; granting an administrator again changes nothing.
func (app *Application) GrantAdmin(ctx context.Context, key tenant.TestKey, userID uuid.UUID) error {
	if key.Key() == (tenant.Key{}) {
		return errors.New("tenant lifecycle requires a parsed test tenant")
	}
	return postgres.RunInTransaction(tenant.WithKey(ctx, key.Key()), app.pool, func(ctx postgres.TxContext) error {
		return app.grantAdmin(ctx, userID)
	})
}

// grantAdmin holds the user's users row lock, as role updates do, so no ban or deletion commits between the check and
// the grant.
func (app *Application) grantAdmin(ctx postgres.TxContext, userID uuid.UUID) error {
	users := profile.NewService(profile.NewRepository(app.pool), identity.NewReader(app.pool))
	if err := users.LockUser(ctx, userID); err != nil {
		return err
	}
	model, err := permissionmodel.New()
	if err != nil {
		return err
	}
	return authz.GrantAdmin(ctx, permissions.NewRelationships(authz.NewRepository(app.pool), model), userID)
}

// VerifyCanonicalDevelopmentAccounts returns the drift of the development base's canonical accounts from their
// fixtures: sign-in, display name, and the roles the base seed gives them, administrator for admin and none for
// reader. It changes nothing.
func VerifyCanonicalDevelopmentAccounts(
	ctx context.Context,
	pool *pgxpool.Pool,
	admin identity.DevelopmentAccount,
	reader identity.DevelopmentAccount,
) error {
	ctx = tenant.WithKey(ctx, tenant.Production())
	return postgres.RunInTransaction(ctx, pool, func(ctx postgres.TxContext) error {
		fixtures := []identity.DevelopmentAccount{admin, reader}
		drift, err := identity.VerifyCanonicalDevelopmentAccounts(ctx, identity.NewRepository(pool), fixtures)
		if err != nil {
			return err
		}
		model, err := permissionmodel.New()
		if err != nil {
			return err
		}
		tuples := authz.NewRepository(pool)
		roles := authz.NewRoles(permissions.NewChecker(tuples, model), permissions.NewRelationships(tuples, model))
		stored, err := roles.UserRoles(ctx, []uuid.UUID{admin.ID, reader.ID})
		if err != nil {
			return err
		}
		for _, want := range []struct {
			account identity.DevelopmentAccount
			role    authz.Role
		}{{admin, authz.RoleAdmin}, {reader, authz.RoleUser}} {
			if got := stored[want.account.ID]; got != want.role {
				drift = append(drift, fmt.Errorf("%s: role is %s, want %s", want.account.DisplayName, got, want.role))
			}
		}
		return errors.Join(drift...)
	})
}
