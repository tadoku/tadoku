package authz

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	requestidentity "github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

// Roles answers and changes the administrator and ban roles stored on the context tenant's app:root object, which
// Permissions defines. Build the checker and relationships from a model that includes Permissions.
type Roles struct {
	checker       *permissions.Checker
	relationships *permissions.Relationships
}

func NewRoles(checker *permissions.Checker, relationships *permissions.Relationships) *Roles {
	return &Roles{checker: checker, relationships: relationships}
}

// RequireAdmin returns unauthorized when nobody is signed in, forbidden for a user who is not an administrator or who
// acts through an OAuth access token, and unavailable when the check fails or the request's ban state is unknown.
func (r *Roles) RequireAdmin(ctx context.Context) error {
	if viaAccessToken(ctx) {
		return errx.NewForbiddenError("administrator access is unavailable to OAuth access tokens")
	}
	return r.checker.Require(ctx, adminPermission())
}

// IsAdmin is false for a request made with an OAuth access token, so a shared operation never grants a token an
// administrator's view.
func (r *Roles) IsAdmin(ctx context.Context) (bool, error) {
	if _, ok := requestidentity.ActorID(ctx); !ok || viaAccessToken(ctx) {
		return false, nil
	}
	return r.checker.Allowed(ctx, adminPermission())
}

func viaAccessToken(ctx context.Context) bool {
	user := requestidentity.FromContext(ctx)
	return user != nil && user.Token != nil
}

func (r *Roles) IsAdminOrFalse(ctx context.Context) bool {
	allowed, err := r.IsAdmin(ctx)
	return err == nil && allowed
}

// RequireProductionAdmin guards writes to data shared by every tenant, such as languages and log units.
func (r *Roles) RequireProductionAdmin(ctx context.Context) error {
	if err := r.RequireAdmin(ctx); err != nil {
		return err
	}

	key, _ := tenant.FromContext(ctx)
	if key != tenant.Production() {
		return errx.NewForbiddenError("shared data is writable only from the production tenant")
	}
	return nil
}

// IsProductionAdmin evaluates tadoku/prod whatever tenant the context carries. A subject that is not a UUID is not an
// administrator.
func (r *Roles) IsProductionAdmin(ctx context.Context, subjectID string) (bool, error) {
	userID, err := uuid.Parse(subjectID)
	if err != nil {
		return false, nil
	}
	return r.checker.AllowedFor(tenant.WithKey(ctx, tenant.Production()), adminPermission(), userID)
}

// Admit checks the signed-in user's ban with one query. A context without a tenant is Unavailable, even for guests.
func (r *Roles) Admit(ctx context.Context) permissions.Admission {
	if _, ok := tenant.FromContext(ctx); !ok {
		return permissions.Unavailable{Err: errx.NewUnavailableError("permissions require a tenant", nil)}
	}

	userID, ok := requestidentity.ActorID(ctx)
	if !ok {
		return permissions.Admitted{}
	}
	banned, err := r.checker.AllowedFor(ctx, isBannedPermission(), userID)
	if err != nil {
		return permissions.AdmittedBanUnknown{Err: err}
	}
	if banned {
		return permissions.Banned{}
	}
	return permissions.Admitted{}
}

// RequireNotBanned refuses a banned user the request names itself, such as one read from a session cookie, with
// ErrBannedAccount.
func (r *Roles) RequireNotBanned(ctx context.Context, userID uuid.UUID) error {
	banned, err := r.checker.AllowedFor(ctx, isBannedPermission(), userID)
	if err != nil {
		return err
	}
	if banned {
		return ErrBannedAccount
	}
	return nil
}

// UserRoles evaluates each user's admin and is_banned permits in the context tenant with two batched checks.
// RoleAdmin wins over RoleBanned, and a user with neither is RoleUser.
func (r *Roles) UserRoles(ctx context.Context, userIDs []uuid.UUID) (map[uuid.UUID]Role, error) {
	admins, err := r.checker.AllowedForEach(ctx, adminPermission(), userIDs)
	if err != nil {
		return nil, err
	}
	banned, err := r.checker.AllowedForEach(ctx, isBannedPermission(), userIDs)
	if err != nil {
		return nil, err
	}

	roles := make(map[uuid.UUID]Role, len(userIDs))
	for _, userID := range userIDs {
		switch {
		case admins[userID]:
			roles[userID] = RoleAdmin
		case banned[userID]:
			roles[userID] = RoleBanned
		default:
			roles[userID] = RoleUser
		}
	}
	return roles, nil
}

// SetBanned stores or removes the user's ban in the context tenant and joins the context's transaction.
func (r *Roles) SetBanned(ctx postgres.TxContext, userID uuid.UUID, banned bool) error {
	if banned {
		return r.relationships.Grant(ctx, bannedRelationship(userID))
	}
	return r.relationships.Revoke(ctx, bannedRelationship(userID))
}

// GrantAdmin makes the user an administrator of the context tenant and joins the context's transaction, or returns
// ErrBannedUser for a banned user. Hold the user's users row lock, as bans do, so no ban commits between the check
// and the grant. Build relationships from a model that includes Permissions.
func GrantAdmin(ctx postgres.TxContext, relationships *permissions.Relationships, userID uuid.UUID) error {
	bans, err := relationships.Read(ctx, permissions.ForUser(userID).Relation(bannedRelation))
	if err != nil {
		return err
	}
	if len(bans) > 0 {
		return ErrBannedUser
	}

	return relationships.Grant(ctx, adminRelationship(userID))
}
