package authz

import (
	"context"
	"errors"
	"maps"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	requestidentity "github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

const granted = errx.Unknown

func TestPermissionsAreValid(t *testing.T) {
	t.Parallel()

	if _, err := permissions.NewModel(Permissions); err != nil {
		t.Error(err)
	}
}

func TestRolesAdministrators(t *testing.T) {
	t.Parallel()
	prodCtx := tenant.WithKey(t.Context(), tenant.Production())

	db := newTestDatabase(t)
	branchCtx := registerTestTenant(t, db, "e2e/roles-0000000a")
	roles, relationships := newTestRoles(t, db.AppPool)
	admin, branchAdmin, user := uuid.New(), uuid.New(), uuid.New()
	grantAdmins(t, prodCtx, db.AppPool, relationships, admin)
	grantAdmins(t, branchCtx, db.AppPool, relationships, branchAdmin)

	cases := []struct {
		name           string
		ctx            context.Context
		userID         uuid.UUID
		wantAdmin      bool
		wantRequire    errx.Kind
		wantProduction errx.Kind
	}{
		{"production admin in production", prodCtx, admin, true, granted, granted},
		{"user in production", prodCtx, user, false, errx.Forbidden, errx.Forbidden},
		{"production admin on a test tenant", branchCtx, admin, false, errx.Forbidden, errx.Forbidden},
		{"test tenant admin in its tenant", branchCtx, branchAdmin, true, granted, errx.Forbidden},
		{"test tenant admin in production", prodCtx, branchAdmin, false, errx.Forbidden, errx.Forbidden},
		{"guest", prodCtx, uuid.Nil, false, errx.Unauthorized, errx.Unauthorized},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := signedIn(tc.ctx, tc.userID)

			isAdmin, err := roles.IsAdmin(ctx)
			orFalse := roles.IsAdminOrFalse(ctx)
			requireErr := roles.RequireAdmin(ctx)
			productionErr := roles.RequireProductionAdmin(ctx)

			if err != nil || isAdmin != tc.wantAdmin {
				t.Errorf("IsAdmin = %t, %v; want %t, nil", isAdmin, err, tc.wantAdmin)
			}
			if orFalse != tc.wantAdmin {
				t.Errorf("IsAdminOrFalse = %t, want %t", orFalse, tc.wantAdmin)
			}
			checkKind(t, "RequireAdmin", requireErr, tc.wantRequire)
			checkKind(t, "RequireProductionAdmin", productionErr, tc.wantProduction)
		})
	}
}

func TestRolesIsProductionAdmin(t *testing.T) {
	t.Parallel()
	prodCtx := tenant.WithKey(t.Context(), tenant.Production())

	db := newTestDatabase(t)
	branchCtx := registerTestTenant(t, db, "e2e/roles-0000000b")
	roles, relationships := newTestRoles(t, db.AppPool)
	admin, branchAdmin := uuid.New(), uuid.New()
	grantAdmins(t, prodCtx, db.AppPool, relationships, admin)
	grantAdmins(t, branchCtx, db.AppPool, relationships, branchAdmin)

	cases := []struct {
		name    string
		ctx     context.Context
		subject string
		want    bool
	}{
		{"production admin without a tenant", t.Context(), admin.String(), true},
		{"production admin from a test tenant", branchCtx, admin.String(), true},
		{"test tenant admin without a tenant", t.Context(), branchAdmin.String(), false},
		{"test tenant admin from its tenant", branchCtx, branchAdmin.String(), false},
		{"user", t.Context(), uuid.NewString(), false},
		{"guest", t.Context(), "guest", false},
		{"empty subject", t.Context(), "", false},
		{"not a UUID", t.Context(), "not-a-uuid", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := roles.IsProductionAdmin(tc.ctx, tc.subject)

			if err != nil || got != tc.want {
				t.Errorf("IsProductionAdmin = %t, %v; want %t, nil", got, err, tc.want)
			}
		})
	}

	t.Run("storage error", func(t *testing.T) {
		closed, _ := newTestRoles(t, closedPool(t, db))

		got, err := closed.IsProductionAdmin(t.Context(), admin.String())

		if got || errx.KindOf(err) != errx.Unavailable {
			t.Errorf("IsProductionAdmin = %t, %v; want false and unavailable", got, err)
		}
	})
}

func TestRolesAdmit(t *testing.T) {
	t.Parallel()
	prodCtx := tenant.WithKey(t.Context(), tenant.Production())

	db := newTestDatabase(t)
	branchCtx := registerTestTenant(t, db, "e2e/roles-0000000c")
	setup, relationships := newTestRoles(t, db.AppPool)
	bannedUser, branchBanned, unbanned, admin, user := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	for _, userID := range []uuid.UUID{bannedUser, unbanned} {
		setBanned(t, prodCtx, db.AppPool, setup, userID, true)
	}
	setBanned(t, prodCtx, db.AppPool, setup, unbanned, false)
	setBanned(t, branchCtx, db.AppPool, setup, branchBanned, true)
	grantAdmins(t, prodCtx, db.AppPool, relationships, admin)
	pool, statements := newLoggedPool(t, db)
	roles, _ := newTestRoles(t, pool)

	cases := []struct {
		name           string
		ctx            context.Context
		userID         uuid.UUID
		want           permissions.Admission
		wantStatements int
	}{
		{"banned user", prodCtx, bannedUser, permissions.Banned{}, 1},
		{"unbanned user", prodCtx, unbanned, permissions.Admitted{}, 1},
		{"user", prodCtx, user, permissions.Admitted{}, 1},
		{"admin", prodCtx, admin, permissions.Admitted{}, 1},
		{"production ban on a test tenant", branchCtx, bannedUser, permissions.Admitted{}, 1},
		{"test tenant ban in its tenant", branchCtx, branchBanned, permissions.Banned{}, 1},
		{"test tenant ban in production", prodCtx, branchBanned, permissions.Admitted{}, 1},
		{"guest", prodCtx, uuid.Nil, permissions.Admitted{}, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			statements.take()

			got := roles.Admit(signedIn(tc.ctx, tc.userID))

			if got != tc.want {
				t.Errorf("Admit = %#v, want %#v", got, tc.want)
			}
			if sent := statements.take(); len(sent) != tc.wantStatements {
				t.Errorf("sent %d statements, want %d: %q", len(sent), tc.wantStatements, sent)
			}
		})
	}

	t.Run("missing tenant", func(t *testing.T) {
		for _, userID := range []uuid.UUID{user, uuid.Nil} {
			got := roles.Admit(signedIn(t.Context(), userID))

			unavailable, ok := got.(permissions.Unavailable)
			if !ok || errx.KindOf(unavailable.Err) != errx.Unavailable {
				t.Errorf("Admit(%v) = %#v, want Unavailable with an unavailable error", userID, got)
			}
		}
	})
}

func TestRolesFailClosed(t *testing.T) {
	t.Parallel()
	ctx := tenant.WithKey(t.Context(), tenant.Production())

	db := newTestDatabase(t)
	working, relationships := newTestRoles(t, db.AppPool)
	broken, _ := newTestRoles(t, closedPool(t, db))
	admin := uuid.New()
	grantAdmins(t, ctx, db.AppPool, relationships, admin)
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	lookupErr := errors.New("ban lookup failed")

	cases := []struct {
		name  string
		roles *Roles
		ctx   context.Context
		cause error
	}{
		{"storage error", broken, signedIn(ctx, admin), nil},
		{"cancelled context", working, signedIn(cancelled, admin), context.Canceled},
		{
			"unknown ban",
			working,
			permissions.WithBanState(signedIn(ctx, admin), permissions.BanUnknown(lookupErr)),
			lookupErr,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			adminCtx := tc.ctx

			isAdmin, isAdminErr := tc.roles.IsAdmin(adminCtx)
			requireErr := tc.roles.RequireAdmin(adminCtx)

			if isAdmin || tc.roles.IsAdminOrFalse(adminCtx) {
				t.Error("IsAdmin or IsAdminOrFalse = true, want false")
			}
			for call, err := range map[string]error{"IsAdmin": isAdminErr, "RequireAdmin": requireErr} {
				if errx.KindOf(err) != errx.Unavailable || (tc.cause != nil && !errors.Is(err, tc.cause)) {
					t.Errorf("%s error = %v, want unavailable wrapping %v", call, err, tc.cause)
				}
			}
		})
	}

	t.Run("ban gate", func(t *testing.T) {
		for name, tc := range map[string]struct {
			roles *Roles
			ctx   context.Context
		}{
			"storage error":     {broken, ctx},
			"cancelled context": {working, cancelled},
		} {
			got := tc.roles.Admit(signedIn(tc.ctx, admin))

			if unknown, ok := got.(permissions.AdmittedBanUnknown); !ok || errx.KindOf(unknown.Err) != errx.Unavailable {
				t.Errorf("%s: Admit = %#v, want AdmittedBanUnknown with an unavailable error", name, got)
			}
		}
	})
}

func TestRolesUserRoles(t *testing.T) {
	t.Parallel()
	ctx := tenant.WithKey(t.Context(), tenant.Production())

	db := newTestDatabase(t)
	setup, relationships := newTestRoles(t, db.AppPool)
	admin, bannedUser, both, stranger := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	grantAdmins(t, ctx, db.AppPool, relationships, admin, both)
	for _, userID := range []uuid.UUID{bannedUser, both} {
		setBanned(t, ctx, db.AppPool, setup, userID, true)
	}
	pool, statements := newLoggedPool(t, db)
	roles, _ := newTestRoles(t, pool)

	got, err := roles.UserRoles(ctx, []uuid.UUID{admin, bannedUser, both, stranger})

	if err != nil {
		t.Fatal(err)
	}
	want := map[uuid.UUID]Role{admin: RoleAdmin, bannedUser: RoleBanned, both: RoleAdmin, stranger: RoleUser}
	if !maps.Equal(got, want) {
		t.Errorf("UserRoles = %v, want %v", got, want)
	}
	if sent := statements.take(); len(sent) != 2 {
		t.Errorf("sent %d statements, want one for each permit: %q", len(sent), sent)
	}

	_, oneErr := roles.UserRoles(t.Context(), []uuid.UUID{admin})
	_, noneErr := roles.UserRoles(t.Context(), nil)
	for _, err := range []error{oneErr, noneErr} {
		if errx.KindOf(err) != errx.Unavailable {
			t.Errorf("UserRoles without a tenant error = %v, want unavailable", err)
		}
	}
}

func TestGrantAdmin(t *testing.T) {
	t.Parallel()
	ctx := tenant.WithKey(t.Context(), tenant.Production())

	db := newTestDatabase(t)
	roles, relationships := newTestRoles(t, db.AppPool)
	user, bannedUser, unbanned := uuid.New(), uuid.New(), uuid.New()
	for _, userID := range []uuid.UUID{bannedUser, unbanned} {
		setBanned(t, ctx, db.AppPool, roles, userID, true)
	}
	setBanned(t, ctx, db.AppPool, roles, unbanned, false)

	cases := []struct {
		name     string
		userID   uuid.UUID
		wantErr  error
		wantRole Role
	}{
		{"user", user, nil, RoleAdmin},
		{"unbanned user", unbanned, nil, RoleAdmin},
		{"banned user", bannedUser, ErrBannedUser, RoleBanned},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := postgres.RunInTransaction(ctx, db.AppPool, func(ctx postgres.TxContext) error {
				return GrantAdmin(ctx, relationships, tc.userID)
			})

			if !errors.Is(err, tc.wantErr) {
				t.Errorf("GrantAdmin error = %v, want %v", err, tc.wantErr)
			}
			got, err := roles.UserRoles(ctx, []uuid.UUID{tc.userID})
			if err != nil {
				t.Fatal(err)
			}
			if got[tc.userID] != tc.wantRole {
				t.Errorf("role after GrantAdmin = %q, want %q", got[tc.userID], tc.wantRole)
			}
		})
	}
}

func newTestRoles(t *testing.T, pool *pgxpool.Pool) (*Roles, *permissions.Relationships) {
	t.Helper()

	model, err := permissions.NewModel(Permissions)
	if err != nil {
		t.Fatal(err)
	}
	repository := NewRepository(pool)
	relationships := permissions.NewRelationships(repository, model)
	return NewRoles(permissions.NewChecker(repository, model), relationships), relationships
}

func grantAdmins(
	t *testing.T,
	ctx context.Context,
	pool *pgxpool.Pool,
	relationships *permissions.Relationships,
	userIDs ...uuid.UUID,
) {
	t.Helper()

	for _, userID := range userIDs {
		inTransaction(t, ctx, pool, func(ctx postgres.TxContext) error {
			return GrantAdmin(ctx, relationships, userID)
		})
	}
}

func setBanned(t *testing.T, ctx context.Context, pool *pgxpool.Pool, roles *Roles, userID uuid.UUID, banned bool) {
	t.Helper()

	inTransaction(t, ctx, pool, func(ctx postgres.TxContext) error { return roles.SetBanned(ctx, userID, banned) })
}

func inTransaction(t *testing.T, ctx context.Context, pool *pgxpool.Pool, work func(postgres.TxContext) error) {
	t.Helper()

	if err := postgres.RunInTransaction(ctx, pool, work); err != nil {
		t.Fatal(err)
	}
}

// signedIn signs in a guest for uuid.Nil, admitted by the baseline ban policy.
func signedIn(ctx context.Context, userID uuid.UUID) context.Context {
	ctx = permissions.WithBanState(ctx, permissions.NotBanned())
	return requestidentity.WithUser(ctx, &requestidentity.User{Actor: requestidentity.Account(userID)})
}

func checkKind(t *testing.T, call string, err error, want errx.Kind) {
	t.Helper()

	if errx.KindOf(err) != want || (err == nil) != (want == granted) {
		t.Errorf("%s error = %v, want kind %v (nil when granted)", call, err, want)
	}
}
