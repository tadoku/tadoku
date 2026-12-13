package profile

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	requestidentity "github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

func TestRepositorySynchronizesAndLocksLocalUsers(t *testing.T) {
	t.Parallel()
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())
	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})

	repository := NewRepository(db.Pool)
	userID := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	sessionCreatedAt := time.Date(2026, time.September, 12, 10, 0, 0, 0, time.UTC)
	displayName := "First name"
	if err := repository.SynchronizeUser(tenantCtx, userID, displayName, sessionCreatedAt, sessionCreatedAt); err != nil {
		t.Fatal(err)
	}

	displayName = "Same-session name"
	if err := repository.SynchronizeUser(tenantCtx, userID, displayName, sessionCreatedAt, sessionCreatedAt.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	var storedDisplayName string
	var updatedAt time.Time
	if err := db.Pool.QueryRow(tenantCtx, `select display_name, updated_at from users where id = $1`, userID).Scan(&storedDisplayName, &updatedAt); err != nil {
		t.Fatal(err)
	}
	if storedDisplayName != "First name" || !updatedAt.Equal(sessionCreatedAt) {
		t.Errorf("equal-session synchronization=(%q, %s), want original values", storedDisplayName, updatedAt)
	}

	displayName = "New session name"
	sessionCreatedAt = sessionCreatedAt.Add(time.Second)
	now := sessionCreatedAt.Add(2 * time.Hour)
	if err := repository.SynchronizeUser(tenantCtx, userID, displayName, sessionCreatedAt, now); err != nil {
		t.Fatal(err)
	}
	if err := db.Pool.QueryRow(tenantCtx, `select display_name, updated_at from users where id = $1`, userID).Scan(&storedDisplayName, &updatedAt); err != nil {
		t.Fatal(err)
	}
	if storedDisplayName != "New session name" || !updatedAt.Equal(now) {
		t.Errorf("new-session synchronization=(%q, %s), want updated values", storedDisplayName, updatedAt)
	}

	if err := repository.SynchronizeUser(tenantCtx, uuid.Nil, "", now, now); err != nil {
		t.Fatalf("permissive synchronization rejected zero UUID and empty display name: %v", err)
	}

	if err := postgres.RunInTransaction(tenantCtx, db.Pool, func(ctx postgres.TxContext) error {
		state, err := repository.LockUser(ctx, userID)
		if err != nil {
			return err
		}
		if state.DeletionLocked || state.Deleted {
			t.Errorf("active user deletion state=%+v, want zero state", state)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	if _, err := db.Pool.Exec(tenantCtx, `update users set deletion_locked_at = $1 where id = $2`, now, userID); err != nil {
		t.Fatal(err)
	}
	if err := repository.SynchronizeUser(tenantCtx, userID, displayName, sessionCreatedAt, now); !errors.Is(err, ErrAccountDeletionInProgress) {
		t.Errorf("synchronize locked user error=%v, want account deletion conflict", err)
	}

	if err := postgres.RunInTransaction(tenantCtx, db.Pool, func(ctx postgres.TxContext) error {
		state, err := repository.LockUser(ctx, userID)
		if err != nil {
			return err
		}
		if !state.DeletionLocked || state.Deleted {
			t.Errorf("locked user deletion state=%+v, want deletion locked", state)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	missingID := uuid.MustParse("22222222-2222-4222-8222-222222222222")
	if err := postgres.RunInTransaction(tenantCtx, db.Pool, func(ctx postgres.TxContext) error {
		_, err := repository.LockUser(ctx, missingID)
		return err
	}); !errors.Is(err, ErrLocalUserNotFound) {
		t.Errorf("lock missing user error=%v, want local user not found", err)
	}
}

func TestRepositorySynchronizeComparesSessionInstantAcrossZones(t *testing.T) {
	t.Parallel()
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())

	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	repository := NewRepository(db.Pool)
	userID := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	updatedAt := time.Date(2026, time.September, 12, 10, 0, 0, 0, time.UTC)
	if err := repository.SynchronizeUser(tenantCtx, userID, "Current name", updatedAt, updatedAt); err != nil {
		t.Fatal(err)
	}
	staleSession := updatedAt.Add(-30 * time.Minute).In(time.FixedZone("JST", 9*60*60))

	err = repository.SynchronizeUser(tenantCtx, userID, "Stale name", staleSession, updatedAt.Add(time.Hour))

	if err != nil {
		t.Fatal(err)
	}
	var storedDisplayName string
	err = db.Pool.QueryRow(tenantCtx, `select display_name from users where id = $1`, userID).Scan(&storedDisplayName)
	if err != nil {
		t.Fatal(err)
	}
	if storedDisplayName != "Current name" {
		t.Errorf(
			"session issued at %s synchronized over update at %s: display_name=%q, want %q",
			staleSession.UTC(),
			updatedAt,
			storedDisplayName,
			"Current name",
		)
	}
}

func TestSynchronizeUserSyncsStorableDisplayName(t *testing.T) {
	t.Parallel()

	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())
	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})

	userID := uuid.MustParse("33333333-3333-4333-8333-333333333333")
	now := time.Date(2026, time.September, 12, 11, 0, 0, 0, time.UTC)
	displayName := "Normal Reader"
	user := &requestidentity.User{
		Actor:       requestidentity.Account(userID),
		DisplayName: displayName,
		IssuedAt:    now,
	}
	ctx := requestidentity.WithUser(tenantCtx, user)
	svc := NewService(NewRepository(db.Pool), nil)

	gotID, err := svc.SynchronizeUser(ctx, user, now)
	if err != nil {
		t.Fatalf("SynchronizeUser: %v", err)
	}
	if gotID != userID {
		t.Errorf("id=%v, want %v", gotID, userID)
	}

	var stored string
	err = db.Pool.QueryRow(
		tenantCtx,
		`select display_name from users where id = $1`,
		userID,
	).Scan(&stored)
	if err != nil {
		t.Fatal(err)
	}
	if stored != displayName {
		t.Errorf("stored display_name=%q, want %q", stored, displayName)
	}
}
