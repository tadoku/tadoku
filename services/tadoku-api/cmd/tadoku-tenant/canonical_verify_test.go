package main

import (
	"reflect"
	"strings"
	"testing"
)

const canonicalVerifyReader = "tenant = 'tadoku/prod' and user_id = '" + developmentReader + "'"

func TestCanonicalDevelopmentAccountsVerifyPasswordDrift(t *testing.T) {
	assertCanonicalDevelopmentAccountsVerifyDrift(
		t,
		"password",
		"update accounts set password_hash = 'changed' where "+canonicalVerifyReader,
		"Dev Reader: password changed",
	)
}

func TestCanonicalDevelopmentAccountsVerifyProfileDrift(t *testing.T) {
	assertCanonicalDevelopmentAccountsVerifyDrift(
		t,
		"profile",
		"update users set display_name = 'Renamed' where tenant = 'tadoku/prod' and id = '"+developmentReader+"'",
		`Dev Reader: display name is "Renamed"`,
	)
}

func TestCanonicalDevelopmentAccountsVerifyAccountDrift(t *testing.T) {
	assertCanonicalDevelopmentAccountsVerifyDrift(
		t,
		"account",
		"delete from accounts where "+canonicalVerifyReader,
		"Dev Reader: no account",
	)
}

func TestCanonicalDevelopmentAccountsVerifyAdminRoleDrift(t *testing.T) {
	assertCanonicalDevelopmentAccountsVerifyDrift(
		t,
		"admin role",
		"delete from permission_relationships where relation = 'admins'",
		"Dev Admin: role is user",
	)
}

func TestCanonicalDevelopmentAccountsVerifyReaderRoleDrift(t *testing.T) {
	assertCanonicalDevelopmentAccountsVerifyDrift(
		t,
		"reader role",
		`insert into permission_relationships
			(tenant, object_type, object_id, relation, subject_type, subject_id)
			values ('tadoku/prod', 'app', 'root', 'banned', 'user', '`+developmentReader+`')`,
		"Dev Reader: role is banned",
	)
}

func assertCanonicalDevelopmentAccountsVerifyDrift(t *testing.T, name, driftSQL, want string) {
	t.Helper()
	verify := append([]string{"canonical-development-accounts", "verify"}, canonicalArgs[1:]...)
	db := canonicalDatabase(t)
	if err := run(t.Context(), canonicalArgs); err != nil {
		t.Fatal(err)
	}
	_, err := db.Pool.Exec(t.Context(), `insert into permission_relationships
			(tenant, object_type, object_id, relation, subject_type, subject_id)
			values ('tadoku/prod', 'app', 'root', 'admins', 'user', $1)`, developmentAdmin)
	if err != nil {
		t.Fatal(err)
	}
	before := developmentSnapshot(t, db)
	if err := run(t.Context(), verify); err != nil {
		t.Fatalf("canonical accounts reported drift: %v", err)
	}
	if !reflect.DeepEqual(before, developmentSnapshot(t, db)) {
		t.Fatal("verify changed data")
	}
	if _, err := db.Pool.Exec(t.Context(), driftSQL); err != nil {
		t.Fatal(err)
	}
	if err := run(t.Context(), verify); err == nil || !strings.Contains(err.Error(), want) {
		t.Errorf("verify after %s drift: %v, want %q", name, err, want)
	}
}
