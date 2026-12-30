package api

import (
	"context"
	"errors"

	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/authz"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/callbackauth"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

var ErrIdentityTenantNotServed = errors.New("tenant not served by this deployment")

// IdentityRegister bans the new account in the same transaction when the sign-up form's hidden decoy field came back
// filled, which only bots do, and answers as it would for anyone else.
func (a *Application) IdentityRegister(
	ctx context.Context,
	registration identity.Registration,
	decoyFilled bool,
) (identity.LoginResult, error) {
	if !decoyFilled {
		return a.identity.Register(ctx, registration)
	}
	prepared, err := a.identity.PrepareRegistration(ctx, registration)
	if err != nil {
		return identity.LoginResult{}, err
	}
	const reason = "decoy field filled"
	var result identity.LoginResult
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		var err error
		if result, err = a.identity.CompleteRegistration(ctx, prepared); err != nil {
			return err
		}
		id := result.Session.Account.ID
		update, err := a.authorization.PrepareRoleUpdate(ctx, authz.RoleUpdateParameters{
			UserID: id, Role: authz.RoleBanned, Reason: reason,
		})
		if err != nil {
			return err
		}
		if err := a.profile.LockUser(ctx, id); err != nil {
			return err
		}
		if _, err := a.authorization.UpdateRole(ctx, update); err != nil {
			return err
		}
		return a.audit.Record(ctx, audit.Event{
			ActorID:     id,
			Subject:     &id,
			Action:      "ban_user",
			Metadata:    map[string]any{"new_role": string(authz.RoleBanned)},
			Description: reason,
		})
	})
	return result, err
}

func (a *Application) IdentityLogin(ctx context.Context, login identity.Login) (identity.LoginResult, error) {
	return a.identity.Login(ctx, login)
}

func (a *Application) IdentityLogout(ctx context.Context, cookieHeader identity.CookieHeader) (identity.Cookie, error) {
	return a.identity.Logout(ctx, cookieHeader)
}

func (a *Application) IdentitySession(
	ctx context.Context,
	cookieHeader identity.CookieHeader,
) (identity.Session, error) {
	return a.identity.Session(ctx, cookieHeader)
}

func (a *Application) IdentityCheckSession(
	ctx context.Context,
	branch string,
	cookieHeader identity.CookieHeader,
) (identity.Session, error) {
	ctx, err := a.callbackTenant(ctx, branch)
	if err != nil {
		return nil, err
	}
	return a.identity.Session(ctx, cookieHeader)
}

// callbackTenant authenticates an Oathkeeper callback and returns ctx for the tenant its X-Dev-Branch names, or
// production without one.
func (a *Application) callbackTenant(ctx context.Context, branch string) (context.Context, error) {
	if !callbackauth.IsAuthenticated(ctx) {
		return nil, errx.NewUnauthorizedError("callback authentication required")
	}
	key := tenant.Production()
	if branch != "" {
		var err error
		key, err = tenant.Parse("tadoku/" + branch)
		if err != nil || key == tenant.Production() {
			return nil, ErrIdentityTenantNotServed
		}
	}
	if !a.deployment.Serves(key) {
		return nil, ErrIdentityTenantNotServed
	}
	return tenant.WithKey(ctx, key), nil
}
