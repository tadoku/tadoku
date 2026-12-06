package main

import (
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/features/authz"
)

// Without --execute grant-admin changes nothing: it returns before it reads configuration or opens a database.
func TestGrantAdminPreviewsWithoutExecute(t *testing.T) {
	for _, value := range postgresconfig.Required("TENANT_POSTGRES") {
		t.Setenv(value, "")
	}
	err := run(t.Context(), []string{"grant-admin", "--tenant", "tadoku/branch-0123abcd", "--user", developmentAdmin})
	if err != nil {
		t.Fatalf("grant-admin without --execute: %v, want a preview", err)
	}
}

func TestGrantAdmin(t *testing.T) {
	db := canonicalDatabase(t)
	user, banned := uuid.NewString(), uuid.NewString()
	_, err := db.Pool.Exec(t.Context(), `insert into users (tenant, id, display_name)
		values
			($1, $2, 'Branch tester'),
			($1, $3, 'Banned tester')`, developmentTenant, user, banned)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Pool.Exec(t.Context(), `insert into permission_relationships
		(tenant, object_type, object_id, relation, subject_type, subject_id)
		values ($1, 'app', 'root', 'banned', 'user', $2)`, developmentTenant, banned)
	if err != nil {
		t.Fatal(err)
	}
	admins := func(id string) int {
		var count int
		err := db.Pool.QueryRow(t.Context(), `select count(*)
			from permission_relationships
			where tenant = $1
				and relation = 'admins'
				and subject_id = $2`, developmentTenant, id).Scan(&count)
		if err != nil {
			t.Fatal(err)
		}
		return count
	}
	grant := func(id string) error {
		return run(t.Context(), []string{"grant-admin", "--tenant", developmentTenant, "--user", id, "--execute"})
	}

	for range 2 {
		if err := grant(user); err != nil {
			t.Fatalf("grant-admin as the runtime role: %v", err)
		}
	}
	if admins(user) != 1 {
		t.Errorf("granted user has %d admins relationships, want 1", admins(user))
	}
	if err := grant(banned); !errors.Is(err, authz.ErrBannedUser) {
		t.Errorf("grant-admin of a banned user: %v, want %v", err, authz.ErrBannedUser)
	}
	if err := grant(uuid.NewString()); err == nil {
		t.Error("grant-admin accepted a user absent from the tenant")
	}
	if admins(banned) != 0 {
		t.Error("banned user became an administrator")
	}
}
