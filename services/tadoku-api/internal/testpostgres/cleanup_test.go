package testpostgres

import (
	"regexp"
	"testing"
)

// TestCleanupCoversEveryMutableTable fails when a migration adds a table that Reset leaves untouched: list it in
// cleanup.sql, or below with the reason Reset may keep its rows.
func TestCleanupCoversEveryMutableTable(t *testing.T) {
	kept := map[string]string{
		"schema_migrations": "migration state",
		"tenant_overrides":  "deleted with its test tenant through on delete cascade",
		"email_contents":    "deleted with its email through on delete cascade",
	}
	db, err := New(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})

	statements := regexp.MustCompile(`--[^\n]*`).ReplaceAllString(cleanupSQL, "")
	rows, err := db.Pool.Query(t.Context(), `select table_name
		from information_schema.tables
		where table_schema = 'public'
			and table_type = 'BASE TABLE'`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var table string
		if err := rows.Scan(&table); err != nil {
			t.Fatal(err)
		}
		if kept[table] == "" && !regexp.MustCompile(`\bpublic\.`+table+`\b`).MatchString(statements) {
			t.Errorf("Reset leaves table %s untouched; add it to cleanup.sql", table)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
}
