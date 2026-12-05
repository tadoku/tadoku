package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRun(t *testing.T) {
	dir := t.TempDir()
	write := func(name, sql string) string {
		t.Helper()
		path := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(sql), 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	queries := filepath.Join(dir, "sql")
	write("sql/logs/logs.sql", "-- name: ListLogs :many\nselect old_value from logs;\n")
	risky := write("0001_risky.up.sql",
		"create function f() returns int language sql as 'select 1';\ncreate index logs_x on logs(x);\n")
	index := write("0002_index.up.sql", "create index logs_x on logs(x);\n")
	drop := write("0003_drop.up.sql", "alter table logs drop column old_value;\n")
	dynamic := write("0005_dynamic.down.sql", "do $$ begin execute 'create function f() returns int'; end $$;\n")
	unparsed := write("0004_unparsed.down.sql", "do $$ begin raise notice 'open; end $$;\n")

	tests := []struct {
		name     string
		args     []string
		code     int
		want     []string
		unwanted []string
	}{
		{
			"all rules",
			[]string{"-queries", queries, risky},
			1,
			[]string{"0001_risky.up.sql:1: db-object", "0001_risky.up.sql:2: create-index-without-concurrently"},
			nil,
		},
		{
			"only db objects",
			[]string{"-queries", queries, "-only", "db-object", risky},
			1,
			[]string{"db-object"},
			[]string{"create-index", "migration-safety-override"},
		},
		{
			"only db objects, none found",
			[]string{"-queries", queries, "-only", "db-object", index},
			0,
			nil,
			[]string{"create-index"},
		},
		{
			"unparsed block under only",
			[]string{"-queries", queries, "-only", "db-object", unparsed},
			1,
			[]string{"unparsed-block"},
			nil,
		},
		{
			"dynamic sql under only",
			[]string{"-queries", queries, "-only", "db-object", dynamic},
			1,
			[]string{"dynamic-sql"},
			nil,
		},
		{
			"skip db objects",
			[]string{"-queries", queries, "-skip", "db-object", risky},
			1,
			[]string{"create-index-without-concurrently", "migration-safety-override"},
			[]string{"db-object"},
		},
		{
			"queries in use",
			[]string{"-queries", queries, drop},
			1,
			[]string{"dropped-name-in-use", "logs/logs.sql"},
			nil,
		},
		{
			"missing queries dir",
			[]string{"-queries", filepath.Join(dir, "missing"), index},
			1,
			[]string{"missing"},
			[]string{"migration-safety-override"},
		},
		{
			"findings explain how to clear them",
			[]string{"-queries", queries, index},
			1,
			[]string{"change the migration", "migration-safety-override", "every finding"},
			nil,
		},
		{
			"clean migration has no footer",
			[]string{"-queries", queries, "-only", "db-object", index},
			0,
			nil,
			[]string{"migration-safety-override"},
		},
		{
			"help",
			[]string{"-h"},
			0,
			[]string{"usage", "does not query a database", "table size", "migration-safety-override"},
			nil,
		},
		{"no migrations", []string{"-queries", queries}, 2, []string{"usage"}, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var out strings.Builder
			if code := run(tt.args, &out); code != tt.code {
				t.Errorf("exit=%d, want %d; output:\n%s", code, tt.code, out.String())
			}
			for _, want := range tt.want {
				if !strings.Contains(out.String(), want) {
					t.Errorf("output lacks %q:\n%s", want, out.String())
				}
			}
			for _, unwanted := range tt.unwanted {
				if strings.Contains(out.String(), unwanted) {
					t.Errorf("output has %q:\n%s", unwanted, out.String())
				}
			}
		})
	}
}
