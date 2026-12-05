package main

import (
	"reflect"
	"strings"
	"testing"
)

func TestCanonicalDevelopmentAccountsVerify(t *testing.T) {
	verify := append([]string{"canonical-development-accounts", "verify"}, canonicalArgs[1:]...)
	seeded := func(t *testing.T) func(string) {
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
		return func(sql string) {
			if _, err := db.Pool.Exec(t.Context(), sql); err != nil {
				t.Fatal(err)
			}
		}
	}
	reader := "tenant = 'tadoku/prod' and user_id = '" + developmentReader + "'"
	for _, drift := range []struct{ name, sql, want string }{
		{"password", "update accounts set password_hash = 'changed' where " + reader, "Dev Reader: password changed"},
		{"profile", "update users set display_name = 'Renamed' where tenant = 'tadoku/prod' and id = '" +
			developmentReader + "'", `Dev Reader: display name is "Renamed"`},
		{"account", "delete from accounts where " + reader, "Dev Reader: no account"},
		{"admin role", "delete from permission_relationships where relation = 'admins'", "Dev Admin: role is user"},
		{"reader role", `insert into permission_relationships
			(tenant, object_type, object_id, relation, subject_type, subject_id)
			values ('tadoku/prod', 'app', 'root', 'banned', 'user', '` + developmentReader + `')`,
			"Dev Reader: role is banned"},
	} {
		t.Run(drift.name, func(t *testing.T) {
			seeded(t)(drift.sql)
			if err := run(t.Context(), verify); err == nil || !strings.Contains(err.Error(), drift.want) {
				t.Errorf("verify after %s drift: %v, want %q", drift.name, err, drift.want)
			}
		})
	}
}
