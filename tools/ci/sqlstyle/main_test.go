package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

const owners = `users: [identity, profile]
languages: [languages]
contests: [contests]
logs: [logs]
jobs: [jobqueue]
accounts: [identity]
pages: [pages]
pages_content: [pages]
tenants: [tenantlifecycle]
scoring_rule_sets: [scoring]
scoring_rules: [scoring]
`

// run writes files into a fresh repository root, runs the check and returns "path:line: rule" per finding.
func run(t *testing.T, files map[string]string, baseOwners []byte) []string {
	t.Helper()
	root := t.TempDir()
	if _, ok := files[ownersPath]; !ok {
		files[ownersPath] = owners
	}
	for name, content := range files {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	var out strings.Builder
	if err := check(root, baseOwners, &out); err != nil && !strings.Contains(err.Error(), "violations") {
		t.Fatalf("check: %v\n%s", err, out.String())
	}
	var findings []string
	for _, line := range strings.Split(out.String(), "\n") {
		parts := strings.SplitN(line, ": ", 3)
		if len(parts) == 3 {
			findings = append(findings, parts[0]+": "+parts[1])
		}
	}
	return findings
}

func TestCheck(t *testing.T) {
	const query = "services/tadoku-api/sql/logs/q.sql"
	const contests = "services/tadoku-api/sql/contests/q.sql"
	const scoring = "services/tadoku-api/sql/scoring/q.sql"
	const migration = "services/tadoku-api/migrations/0079_x.up.sql"
	const oldMigration = "services/tadoku-api/migrations/0073_x.up.sql"
	const goTest = "services/tadoku-api/features/logs/logs_test.go"
	const seed = ".dev/seed.sql"
	goFile := func(body string) string {
		return "package logs\n\nfunc f() {\n" + body + "\n}\n"
	}
	cases := []struct {
		name, path, source, want string
	}{
		{"uppercase keywords", query,
			"-- name: A :many\nSELECT id FROM logs;\n",
			"2: keyword-case"},
		{"uppercase string literals", query,
			"select id from logs where kind = 'INSERT';\n",
			""},
		{"comma without space", query,
			"select id,user_id from logs;\n",
			"1: comma-space"},
		{"space before comma", query,
			"select id , user_id from logs;\n",
			"1: comma-space"},
		{"comma then space", query,
			"select id, user_id from logs;\n",
			""},
		{"one-line statement", query,
			"select id from logs where id = 1 and user_id = 2;\n",
			""},
		{"clause sharing a line", query,
			"select id\nfrom logs where id = 1;\n",
			"2: clause-line"},
		{"clause per line", query,
			"select id\nfrom logs\nwhere id in (select log_id from logs where id = 1)\norder by id;\n",
			""},
		{"multi-line subquery", query,
			"select id\nfrom logs\nwhere exists (\n  select 1 from logs\n  where id = 1\n);\n",
			"4: clause-line"},
		{"join sharing a line", query,
			"select logs.id\nfrom logs join users on users.id = logs.user_id;\n",
			"2: clause-line"},
		{"join on its own line", query,
			"select logs.id\nfrom logs\nleft join users on users.id = logs.user_id;\n",
			""},
		{"delete from", query,
			"delete from logs\nwhere id = 1;\n",
			""},
		{"conditions sharing a line", query,
			"select id\nfrom logs\nwhere id = 1 and user_id = 2;\n",
			"3: condition-line"},
		{"trailing and", query,
			"select id\nfrom logs\nwhere id = 1 and\n  user_id = 2;\n",
			"3: condition-line"},
		{"leading and", query,
			"select id\nfrom logs\nwhere (id = 1 or id = 3)\n  and user_id between 1 and 2;\n",
			""},
		{"join conditions sharing a line", query,
			"select logs.id\nfrom logs\n" +
				"join users on users.id = logs.user_id and users.tenant = logs.tenant\nwhere logs.id = 1;\n",
			"3: condition-line"},
		{"join conditions leading", query,
			"select logs.id\nfrom logs\njoin users\n  on users.id = logs.user_id\n  and users.tenant = logs.tenant;\n",
			""},
		{"distinct on", query,
			"select distinct on (id) id, a and b as both\nfrom logs;\n",
			""},
		{"conflict update with or", query,
			"insert into logs (id, x)\nvalues (1, 2)\non conflict (id) do update set x = excluded.x or logs.x;\n",
			""},
		{"one-line case", query,
			"select case when id = 1 then 'a' else 'b' end\nfrom logs;\n",
			"1: case-line"},
		{"multi-line case", query,
			"select\n  case\n    when id = 1 then 'a'\n    else 'b'\n  end\nfrom logs;\n",
			""},
		{"rows sharing a line", query,
			"insert into logs (id, user_id)\nvalues (1, 2), (3, 4);\n",
			"2: row-line"},
		{"row per line", query,
			"insert into logs (id, user_id)\nvalues\n  (1, 2),\n  (3, 4);\n",
			""},
		{"rows wrapped differently", query,
			"insert into logs (id, user_id, kind)\nvalues\n  (1, 2,\n   'a'),\n  (3,\n   4, 'b');\n",
			"5: row-wrap"},
		{"rows wrapped alike", query,
			"insert into logs (id, user_id, kind)\nvalues\n  (1, 2,\n   'a'),\n  (3, 4,\n   'b');\n",
			""},

		{"values after the column list", query,
			"insert into logs (\n  id,\n  user_id\n) values (\n  1,\n  2\n);\n",
			""},
		{"conflict target after rows", query,
			"insert into logs (id, user_id)\nvalues (1, 2)\non conflict (id) do nothing;\n",
			""},
		{"one-line CTE body", query,
			"with x as (\n  select id from logs where id = 1\n)\nselect id\nfrom x;\n",
			""},
		{"locked alias", query,
			"select l.id\nfrom logs l\nfor update of l;\n",
			""},

		{"go uppercase keywords", goTest,
			goFile("\tdb.Exec(ctx, \"DELETE FROM logs\")"),
			"4: keyword-case"},
		{"go concatenated statement", goTest,
			goFile("\tdb.Exec(ctx, \"select id \"+\n\t\t\"from logs\")"),
			"4: go-raw-string"},
		{"go concatenated keywords", goTest,
			goFile("\tdb.Exec(ctx, \"update \"+\"logs SET id = 1\")"),
			"4: keyword-case"},
		{"go continuation not indented", goTest,
			goFile("\tdb.QueryRow(ctx, `select id\nfrom logs`)"),
			"5: go-indent"},
		{"go continuation indented", goTest,
			goFile("\tdb.QueryRow(ctx, `select id\n\t\tfrom logs\n\t\twhere id = 1\n\t\t  and user_id = 2`)"),
			""},
		{"go statement on its own line", goTest,
			goFile("\tdb.Exec(ctx,\n\t\t`select id\n\t\tfrom logs`,\n\t)"),
			""},
		{"go clause sharing a line", goTest,
			goFile("\tdb.QueryRow(ctx, `select id\n\t\tfrom logs where id = 1`)"),
			"5: clause-line"},
		{"go constant statement", goTest,
			"package logs\n\nconst q = `SELECT 1`\n\nfunc f() { db.Exec(ctx, q) }\n",
			"3: keyword-case"},
		{"go statement in a local variable", "services/tadoku-api/infra/postgres/x.go",
			"package postgres\n\nfunc f() {\n\tq := \"DELETE FROM logs\"\n\tpool.Exec(ctx, q)\n}\n",
			"4: keyword-case, 4: table-query"},
		{"go bound value", goTest,
			goFile("\tdb.Exec(ctx, statement, \"BEGIN\")"),
			""},
		{"go batch statement", goTest,
			goFile("\tbatch.Queue(\"DELETE FROM logs\")"),
			"4: keyword-case"},
		{"go statement passed to a helper", goTest,
			goFile("\twriteRows(t, `update logs\n\t\tset id = 1\n\t\twhere id = 2 and user_id = 3`)"),
			"6: condition-line"},
		{"go one-line statement around a constant", goTest,
			"package logs\n\nconst cols = \"id, user_id\"\n\n" +
				"func f() { db.Query(ctx, \"select \"+cols+\" from logs where id = $1\", id) }\n",
			""},
		{"go constant reused in another statement", "services/tadoku-api/infra/postgres/x.go",
			"package postgres\n\nconst base = \"select 1\"\n\nfunc f() {\n\ttx.QueryRow(ctx, base)\n" +
				"\ttx.QueryRow(ctx, base+\" from logs\")\n}\n",
			"3: table-query"},
		{"go statement in a fixture list", goTest,
			"package logs\n\nvar fixtures = []string{\n\t`select id\n\tfrom logs where id = 1`,\n}\n",
			"5: clause-line"},
		{"go statement in a struct field", goTest,
			"package logs\n\nvar cases = []struct{ sql string }{\n\t{sql: \"update logs set id=1,user_id=2\"},\n}\n",
			"4: comma-space"},
		{"go message naming no owned table", "services/tadoku-api/infra/postgres/x.go",
			"package postgres\n\nfunc f() { slog.Info(\"delete from cache\") }\n",
			""},
		{"go statement built at run time", goTest,
			goFile("\tdb.QueryRow(ctx, \"select count(*) \"+where)"),
			""},
		{"generated Go", "services/tadoku-api/internal/x/x.sql.go",
			"// Code generated by sqlc. DO NOT EDIT.\n\npackage x\n\n" +
				"func f() { pool.Exec(ctx, \"delete from logs\") }\n",
			""},
		{"table query outside sqlc", "services/tadoku-api/internal/x/x.go",
			"package x\n\nfunc f() { pool.Exec(ctx, \"delete from logs\") }\n",
			"3: table-query"},
		{"session query outside sqlc", "services/tadoku-api/infra/postgres/tx.go",
			"package postgres\n\nfunc f() { tx.Exec(ctx, \"select set_config($1, $2, true)\", a, b) }\n",
			""},
		{"test fixture package", "services/tadoku-api/internal/testpostgres/seed.go",
			"package testpostgres\n\nfunc f() { pool.Exec(ctx, \"delete from logs\") }\n",
			""},

		{"write by another feature", contests,
			"update logs set id = 1 where id = 2;\n",
			"1: table-owner"},
		{"write by owner", query,
			"update logs set id = 1 where id = 2;\n",
			""},
		{"write in a CTE", contests,
			"with d as (delete from logs where id = 1 returning id) select id from d;\n",
			"1: table-owner"},
		{"another feature's main table", contests,
			"-- name: ListLanguagesForContest :many\nselect code, name\nfrom languages\n" +
				"left join contests on languages.code = any(contests.language_code_allow_list);\n",
			"2: table-owner"},
		{"another feature's table in a CTE", contests,
			"with x as (select code from languages) select code from x;\n",
			"1: table-owner"},
		{"another feature's table joined", contests,
			"select contests.id, users.display_name\nfrom contests\n" +
				"join users on users.id = contests.owner_user_id;\n",
			""},
		{"another feature's table in public", contests,
			"select code from public.languages;\n",
			"1: table-owner"},
		{"another feature's table in a subquery expression", contests,
			"select id from contests where exists (select 1 from logs where logs.id = contests.id);\n",
			""},
		{"another feature's table joined in a subquery", contests,
			"select id\nfrom contests\nwhere owner_user_id in (\n  select contests.owner_user_id\n  from contests\n" +
				"  join users on users.id = contests.owner_user_id\n);\n",
			""},
		{"merge into another feature's table", contests,
			"merge into languages l\nusing contests c on c.title = l.name\n" +
				"when matched then update set name = c.title;\n",
			"1: table-owner"},
		{"truncate another feature's table", contests,
			"truncate languages;\n",
			"1: table-owner"},
		{"insert from another feature's table", contests,
			"insert into contests (title)\nselect name\nfrom languages;\n",
			"1: table-owner"},
		{"CTE over another feature's qualified table", contests,
			"with languages as (select code from public.languages) select code from languages;\n",
			"1: table-owner"},
		{"CTE shadowing a table", contests,
			"with languages as (select code from languages) select code from languages;\n",
			"1: table-owner"},
		{"shared owner", "services/tadoku-api/sql/profile/q.sql",
			"update users set display_name = 'a' where id = 1;\n",
			""},
		{"unowned table", query,
			"select id from widgets;\n",
			"1: table-owner"},

		{"rule set update without draft guard", scoring,
			"update scoring_rule_sets set name = 'x' where id = 1;\n",
			"1: published-rule-set"},
		{"rule set publish", scoring,
			"update scoring_rule_sets\nset status = 'published'\nwhere id = 1\n  and status = 'draft';\n",
			""},
		{"rule set publish through an alias", scoring,
			"update scoring_rule_sets r\nset status = 'published'\nwhere r.id = 1\n  and r.status = 'draft';\n",
			""},
		{"rule set update guarded by another row", scoring,
			"update scoring_rule_sets target\nset name = source.name\nfrom scoring_rule_sets source\n" +
				"where target.id = source.id\n  and source.status = 'draft';\n",
			"1: published-rule-set"},
		{"rule update in a do block", migration,
			"select set_config('tadoku.tenant', 'tadoku/prod', true);\n" +
				"do $$ begin update scoring_rules set rate = 2; end $$;\n",
			"2: published-rule-set"},
		{"rule set delete in a function", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\n" +
				"create function f() returns void language sql as $$ delete from public.scoring_rule_sets $$;\n",
			"2: published-rule-set"},
		{"rule delete", scoring,
			"delete from scoring_rules where rule_set_id = 1;\n",
			"1: published-rule-set"},
		{"rule update in a migration", migration,
			"select set_config('tadoku.tenant', 'tadoku/prod', true);\nupdate scoring_rules set rate = 2;\n",
			"2: published-rule-set"},
		{"rule upsert", scoring,
			"insert into scoring_rules (rule_set_id, rate)\nvalues (1, 2)\n" +
				"on conflict (rule_set_id) do update set rate = excluded.rate;\n",
			"1: published-rule-set"},
		{"rule insert", scoring,
			"insert into scoring_rules (rule_set_id, rate)\nvalues (1, 2)\non conflict (rule_set_id) do nothing;\n",
			""},
		{"rule merge", scoring,
			"merge into scoring_rules r\nusing scoring_rule_sets s on s.id = r.rule_set_id\n" +
				"when matched then delete;\n",
			"1: published-rule-set"},
		{"rule truncate in a migration", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\ntruncate scoring_rules;\n",
			"2: published-rule-set"},
		{"rule truncate in a do block", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\ndo $$ begin truncate scoring_rules; end $$;\n",
			"2: published-rule-set"},
		{"rule upsert in a do block", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\n" +
				"do $$ begin insert into scoring_rules (id) values (1)\n" +
				"on conflict (id) do update set rate = 2; end $$;\n",
			"2: published-rule-set"},
		{"rule merge in a do block", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\n" +
				"do $$ begin merge into scoring_rules r using logs on true when matched then delete; end $$;\n",
			"2: published-rule-set"},
		{"grandfathered migration", oldMigration,
			"UPDATE scoring_rules SET rate = 2;\n",
			""},

		{"clock in a query", contests,
			"select id from contests where ends_at > now();\n",
			"1: clock"},
		{"current_date in a query", contests,
			"select id from contests where ends_at > current_date;\n",
			"1: clock"},
		{"clock in job leases", "services/tadoku-api/sql/jobqueue/q.sql",
			"update jobs set leased_until = now() where id = 1;\n",
			""},
		{"clock as a value", contests,
			"insert into contests (id, created_at) values (1, now());\n",
			""},
		{"bound date", contests,
			"select id from contests where ends_at > sqlc.arg(today);\n",
			""},

		{"data migration without tenant", migration,
			"insert into logs (id) values (1);\n",
			"1: migration-tenant"},
		{"data migration with tenant", migration,
			"begin;\nselect set_config('tadoku.tenant', 'tadoku/prod', true);\ninsert into logs (id) values (1);\n" +
				"commit;\n",
			""},
		{"tenant registry migration", migration,
			"insert into tenants (key) values ('a');\n",
			""},
		{"tenant set in a filtered select", migration,
			"select set_config('tadoku.tenant', 'tadoku/prod', true) where false;\ninsert into logs (id) values (1);\n",
			"2: migration-tenant"},
		{"tenant set in a committed transaction", migration,
			"begin;\nselect set_config('tadoku.tenant', 'tadoku/prod', true);\ncommit;\n" +
				"insert into logs (id) values (1);\n",
			"4: migration-tenant"},
		{"tenant reset", migration,
			"begin;\nselect set_config('tadoku.tenant', 'tadoku/prod', true);\nreset tadoku.tenant;\n" +
				"update logs set id = 1;\ncommit;\n",
			"4: migration-tenant"},
		{"data migration in a do block without tenant", migration,
			"do $$ begin update logs set amount = 0; end $$;\n",
			"1: migration-tenant"},
		{"locking read in a do block", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\n" +
				"do $$ begin perform id from logs for update; end $$;\n",
			""},
		{"page copy in a do block", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\n" +
				"do $$ begin update pages_content set html = 'x'; end $$;\n",
			"2: page-copy"},
		{"quoted table in a do block", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\n" +
				"do $$ begin delete from \"scoring_rules\"; end $$;\n",
			"2: published-rule-set"},
		{"notice text in a do block", migration,
			"do $$ begin raise notice 'update pages after deployment'; end $$;\n",
			""},
		{"all tenants switched off", migration,
			"select set_config('tadoku.all_tenants', 'off', true);\ndelete from logs;\n",
			"2: migration-tenant"},
		{"empty tenant", migration,
			"select set_config('tadoku.tenant', '', true);\ndelete from logs;\n",
			"2: migration-tenant"},
		{"function defined in a migration", migration,
			"create function f() returns trigger language plpgsql as $$\n" +
				"begin insert into logs (id) values (1); return new; end $$;\n",
			""},
		{"tenant set inside a do block", migration,
			"do $$ declare t record; begin for t in select key from tenants loop\n" +
				"perform set_config('tadoku.tenant', t.key, true); update logs set amount = 0; end loop; end $$;\n",
			""},
		{"page copy in a migration", migration,
			"select set_config('tadoku.tenant', 'tadoku/prod', true);\nupdate pages set html = 'x';\n",
			"2: page-copy"},
		{"schema migration style", migration,
			"CREATE TABLE x (id int);\n",
			"1: keyword-case"},

		{"seed account with a real address", seed,
			"\\if :{?tenant}\n\\endif\ninsert into accounts (user_id, email, password_hash)\n" +
				"select user_id, 'a@example.com', '!'\nfrom field;\n",
			"3: seed-account"},
		{"seed account with a usable password", seed,
			"insert into accounts (user_id, email, password_hash)\n" +
				"select user_id, 'a-' || n || '@example.invalid', :'hash'\nfrom field;\n",
			"1: seed-account"},
		{"seed user with a fixed id", seed,
			"select set_config('tadoku.tenant', :'tenant', true)\n\\gset\n" +
				"insert into users (id, display_name)\nvalues ('11111111-1111-4111-8111-111111111111', 'a');\n",
			"3: seed-account"},
		{"seed account update", seed,
			"update accounts set password_hash = :'hash';\n",
			"1: seed-account"},
		{"seed account without columns", seed,
			"insert into accounts values (:'id', 'admin@tadoku.app', :'hash');\n",
			"1: seed-account"},
		{"seed account upsert", seed,
			"insert into accounts (user_id, email, password_hash)\n" +
				"select user_id, 'a@example.invalid', '!'\nfrom field\n" +
				"on conflict (user_id) do update set password_hash = :'hash';\n",
			"1: seed-account"},
		{"colon in a seed string", seed,
			"insert into posts (id, html)\nvalues (:'id', '<a href=\"mailto:a@example.invalid\">Reader:Alpha</a>');\n",
			""},
		{"seed accounts in a union", seed,
			"insert into accounts (user_id, email, password_hash)\nselect user_id, 'a@example.invalid', '!'\n" +
				"from field\nunion all\nselect user_id, 'b@example.org', 'x'\nfrom field;\n",
			"1: seed-account"},
		{"seed account update in a do block", seed,
			"do $$ begin update accounts set password_hash = 'x'; end $$;\n",
			"1: seed-account"},
		{"seed participant", seed,
			"select set_config('tadoku.tenant', :'tenant', true)\n\\gset\n" +
				"insert into accounts (user_id, email, password_hash)\n" +
				"select user_id, 'a-' || n || '@example.invalid', '!'\nfrom field;\n",
			""},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			got := run(t, map[string]string{tt.path: tt.source}, nil)
			var want []string
			for _, finding := range strings.Split(tt.want, ", ") {
				if finding != "" {
					want = append(want, tt.path+":"+finding)
				}
			}
			if !slices.Equal(got, want) {
				t.Fatalf("findings=%q, want %q", got, want)
			}
		})
	}
}

func TestOwnersOnlyShrink(t *testing.T) {
	const query = "select id from logs;\n"
	cases := []struct {
		name string
		base string
		head string
		want []string
	}{
		{"owner added", "logs: [logs]\n", "logs: [logs, contests]\n",
			[]string{ownersPath + ":1: owner-added"}},
		{"owner removed", "logs: [logs, contests]\n", "logs: [logs]\n", nil},
		{"new table", "", "logs: [logs]\nwidgets: [logs, contests]\n", nil},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			files := map[string]string{ownersPath: tt.head, "services/tadoku-api/sql/logs/q.sql": query}
			got := run(t, files, []byte(tt.base))
			if !slices.Equal(got, tt.want) {
				t.Fatalf("findings=%q, want %q", got, tt.want)
			}
		})
	}
}
