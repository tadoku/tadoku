package testpostgres

import (
	"reflect"
	"regexp"
	"testing"
)

// TestCleanupCoversEveryMutableTable fails when a migration adds a table that Reset leaves untouched: list it in
// cleanup.sql, or below with the reason Reset may keep its rows.
func TestCleanupCoversEveryMutableTable(t *testing.T) {
	kept := map[string]string{
		"schema_migrations":                            "migration state",
		"tenant_overrides":                             "deleted with its test tenant through on delete cascade",
		"email_contents":                               "deleted with its email through on delete cascade",
		"tadoku_test_language_baseline":                "read-only baseline the reset restores languages from",
		"tadoku_test_scoring_rule_sets_baseline":       "read-only baseline the reset restores scoring rule sets from",
		"tadoku_test_scoring_rules_baseline":           "read-only baseline the reset restores scoring rules from",
		"tadoku_test_platform_scoring_config_baseline": "read-only baseline for the platform scoring config",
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

	cleared := clearedTables(cleanupSQL)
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
		if kept[table] == "" && !cleared[table] {
			t.Errorf("Reset leaves table %s untouched; add it to cleanup.sql", table)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
}

var (
	ignoredSQL   = regexp.MustCompile(`(?s)--[^\n]*|/\*.*?\*/|\bto_regclass\([^)]*\)`)
	truncateList = regexp.MustCompile(`(?is)\btruncate\s+table\s+(.*?)\brestart\s+identity\b`)
	deleteTarget = regexp.MustCompile(`(?i)\bdelete\s+from\s+public\.(\w+)`)
	publicTable  = regexp.MustCompile(`\bpublic\.(\w+)`)
)

// clearedTables returns the tables a cleanup script truncates or deletes from, ignoring comments.
func clearedTables(script string) map[string]bool {
	script = ignoredSQL.ReplaceAllString(script, "")
	cleared := map[string]bool{}
	for _, list := range truncateList.FindAllStringSubmatch(script, -1) {
		for _, table := range publicTable.FindAllStringSubmatch(list[1], -1) {
			cleared[table[1]] = true
		}
	}
	for _, table := range deleteTarget.FindAllStringSubmatch(script, -1) {
		cleared[table[1]] = true
	}
	return cleared
}

func TestClearedTablesReadsOnlyClearingStatements(t *testing.T) {
	got := clearedTables(`
-- delete from public.commented;
/* truncate table public.blocked restart identity; */
select * from public.read_only;
truncate table public.a, public.b' || ', public.c'
  || case when to_regclass('public.probed') is null then '' else '' end || ' restart identity;
delete from public.d;`)
	want := map[string]bool{"a": true, "b": true, "c": true, "d": true}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("clearedTables = %v, want %v", got, want)
	}
}
