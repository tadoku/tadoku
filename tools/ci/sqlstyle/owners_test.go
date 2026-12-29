package main

import (
	"slices"
	"testing"
)

func TestOwnerRules(t *testing.T) {
	runCases(t, []checkCase{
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
		{"join after a function", contests,
			"select l.code from unnest(array['en']) u join languages l on l.code = u;\n",
			"1: table-owner"},
		{"join after a constant", contests,
			"select l.code from (select 1) _ join languages l on true;\n",
			"1: table-owner"},
		{"join after a constant CTE", contests,
			"with x as (select 1) select l.code from x join languages l on true;\n",
			"1: table-owner"},
		{"join using an owned CTE", query,
			"with x as (select language_code as code from logs) select name from x join languages using (code);\n",
			""},
		{"join using rows returned by a write", query,
			"with x as (delete from logs returning language_code as code) " +
				"select name from x join languages using (code);\n",
			""},
		{"nested CTE leaves the outer constant unchanged", contests,
			"with x as (select 1), y as (with x as (select id from contests) select id from x) " +
				"select l.code from x join languages l on true;\n",
			"1: table-owner"},
		{"later from item", contests,
			"select l.code from (select 1) _, languages l;\n",
			"1: table-owner"},
		{"right join", contests,
			"select l.code from contests right join languages l on false;\n",
			"1: table-owner"},
		{"full join", contests,
			"select l.code from contests full join languages l on false;\n",
			"1: table-owner"},
		{"cross join", contests,
			"select l.code from contests cross join languages l;\n",
			"1: table-owner"},
		{"subquery without an outer from", contests,
			"select array(select code from languages);\n",
			"1: table-owner"},
		{"join using an owned derived table", query,
			"select name from (select language_code as code from logs) scores join languages using (code);\n",
			""},
		{"correlated lateral lookup", query,
			"select l.name from logs left join lateral (" +
				"select name from languages where code = logs.language_code) l on true;\n",
			""},
		{"owned subquery with a correlated filter", contests,
			"select array(select id from contests where exists (select 1 from logs where logs.id = contests.id));\n",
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
		{"rule set delete in a function with a standard sql body", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\n" +
				"create function f() returns void begin atomic delete from scoring_rule_sets; end;\n",
			"2: published-rule-set"},
		{"function with a return body", migration,
			"create function f() returns int return 1;\n",
			""},
		{"tenant set from a set-returning function", migration,
			"select set_config('tadoku.tenant', generate_series(1, 0)::text, true);\ndelete from logs;\n",
			"2: migration-tenant"},
		{"tenant cleared with a cast empty string", migration,
			"select set_config('tadoku.tenant', ''::text, true);\ndelete from logs;\n",
			"2: migration-tenant"},
		{"tenant cleared with an upper-case name", migration,
			"select set_config('tadoku.tenant', 'tadoku/prod', true);\n" +
				"select set_config('TADOKU.TENANT', '', true);\ndelete from logs;\n",
			"3: migration-tenant"},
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
		{"tenant set only as a fallback argument", migration,
			"select coalesce(current_setting('tadoku.tenant', true),\n" +
				"set_config('tadoku.tenant', 'tadoku/prod', true));\ndelete from logs;\n",
			"3: migration-tenant"},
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
		{"all tenants switched off locally", migration,
			"set local tadoku.all_tenants = 'off';\ndelete from logs;\n",
			"2: migration-tenant"},
		{"empty local tenant", migration,
			"set local tadoku.tenant = '';\ndelete from logs;\n",
			"2: migration-tenant"},
		{"local tenant", migration,
			"set local tadoku.tenant = 'tadoku/prod';\ndelete from logs;\n",
			""},
		{"local all tenants", migration,
			"set local tadoku.all_tenants = on;\ndelete from logs;\n",
			""},
		{"all tenants switched on then off", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\n" +
				"select set_config('tadoku.all_tenants', 'off', true);\ndelete from logs;\n",
			"3: migration-tenant"},
		{"write before the tenant in a do block", migration,
			"do $$ begin update logs set amount = 0;\n" +
				"perform set_config('tadoku.tenant', 'tadoku/prod', true); end $$;\n",
			"1: migration-tenant"},
		{"all tenants switched off in a do block", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\n" +
				"do $$ begin perform set_config('tadoku.all_tenants', 'off', true);\n" +
				"update logs set amount = 0; end $$;\n",
			"2: migration-tenant"},
		{"tenant cleared later in a loop", migration,
			"select set_config('tadoku.tenant', 'tadoku/prod', true);\n" +
				"do $$ begin for i in 1..2 loop update logs set amount = 0;\n" +
				"perform set_config('tadoku.tenant', '', true); end loop; end $$;\n",
			"2: migration-tenant"},
		{"commented-out tenant in a do block", migration,
			"do $$ begin /* perform set_config('tadoku.tenant', 'tadoku/prod', true); */\n" +
				"update logs set amount = 0; end $$;\n",
			"1: migration-tenant"},
		{"quote in a block comment", migration,
			"select set_config('tadoku.all_tenants', 'on', true);\n" +
				"do $$ begin /* it's */ delete from scoring_rules; raise notice 'done'; end $$;\n",
			"2: published-rule-set"},
		{"write named in a block comment", migration,
			"do $$ begin /* update pages later */ null; end $$;\n",
			""},
		{"dynamic SQL in a do block", migration,
			"do $$ begin execute 'delete from scoring_rules'; end $$;\n",
			"1: routine-body"},
		{"data-modifying CTE in a function", migration,
			"create function f() returns void language sql as $$\n" +
				"with removed as (delete from logs returning language_code)\n" +
				"delete from scoring_rules where language_code in (select language_code from removed) $$;\n",
			"1: published-rule-set"},
		{"function in another language", migration,
			"create function f() returns int language c as 'lib', 'f';\n",
			"1: routine-body"},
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
	})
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
