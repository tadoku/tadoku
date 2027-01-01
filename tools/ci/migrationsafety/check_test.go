package migrationsafety

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const (
	header = "-- Run outside a transaction so writes continue while the index builds.\n" +
		"-- If it fails, inspect pg_index.indisvalid and repair by dropping the invalid index.\n"
	lockTimeout = "set local lock_timeout = '5s'; "
)

func queryDir(t *testing.T, files map[string]string) string {
	t.Helper()
	dir := t.TempDir()
	for name, sql := range files {
		path := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(sql), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func TestCheck(t *testing.T) {
	tests := []struct {
		name string
		sql  string
		want []string
	}{
		{
			"blocking index",
			lockTimeout + `create index users_email on users(email);`,
			[]string{"create-index-without-concurrently"},
		},
		{"concurrent index", header + `create index concurrently users_email on users(email);`, nil},
		{
			"concurrent index without header",
			`create index concurrently users_email on users(email);`,
			[]string{"non-transactional-without-header"},
		},
		{
			"header without repair",
			"-- Run outside a transaction.\n-- If it fails, inspect pg_index.indisvalid.\ncreate index " +
				"concurrently users_email on users(email);",
			[]string{"non-transactional-without-header"},
		},
		{
			"drop index concurrently without header",
			`drop index concurrently users_email;`,
			[]string{"non-transactional-without-header"},
		},
		{
			"reindex concurrently without header",
			`reindex index concurrently users_email;`,
			[]string{"non-transactional-without-header"},
		},
		{"function", `create function f() returns int language sql as 'select 1';`, []string{"db-object"}},
		{"procedure", `create procedure p() language sql as 'select 1';`, []string{"db-object"}},
		{
			"trigger",
			lockTimeout + `create trigger t after insert on logs for each row execute function f();`,
			[]string{"db-object"},
		},
		{
			"constraint trigger",
			lockTimeout + `create constraint trigger t after insert on logs deferrable initially deferred ` +
				`for each row execute function f();`,
			[]string{"db-object"},
		},
		{"event trigger", `create event trigger e on ddl_command_start execute function f();`, []string{"db-object"}},
		{"cron function", `select cron.schedule('round', '0 1 21 12 *', 'select 1');`, []string{"cron"}},
		{
			"cron job insert",
			`insert into cron.job (schedule, command) values ('0 1 21 12 *', 'select 1');`,
			[]string{"cron"},
		},
		{"cron job update", `update cron.job set active = false;`, []string{"cron"}},
		{"pg_cron extension", `create extension if not exists pg_cron;`, []string{"cron"}},
		{"other extension", `create extension if not exists pgcrypto;`, nil},
		{"grant", `grant select on logs to tadoku_tenant_lifecycle;`, []string{"role-or-grant"}},
		{"grant role", `grant tadoku_tenant_lifecycle to tadoku_api;`, []string{"role-or-grant"}},
		{"create role", `create role tadoku_reader nologin;`, []string{"role-or-grant"}},
		{"alter role", `alter role tadoku_api set search_path = data;`, []string{"role-or-grant"}},
		{"drop role", `drop role if exists tadoku_tenant_lifecycle;`, []string{"role-or-grant"}},
		{"revoke", `revoke execute on function f(text) from public;`, nil},
		{
			"default privileges",
			`alter default privileges grant select on tables to tadoku_tenant_lifecycle;`,
			[]string{"role-or-grant"},
		},
		{"revoke default privileges", `alter default privileges revoke execute on functions from public;`, nil},
		{
			"grant in do block",
			`do $$ begin grant select on logs to tadoku_tenant_lifecycle; end $$;`,
			[]string{"role-or-grant"},
		},
		{
			"cron in do block",
			`do $$ begin perform cron.schedule('r', '0 1 * * *', 'select 1'); end $$;`,
			[]string{"cron"},
		},
		{"jobs delete in do block", `do $$ begin delete from jobs; end $$;`, []string{"jobs-rewrite"}},
		{
			"jobs update in do block",
			`do $body$ begin update only data.jobs set payload = '{}'; end $body$;`,
			[]string{"jobs-rewrite"},
		},
		{
			"role in do block",
			`do $$ begin create user tadoku_reader; end $$;`,
			[]string{"role-or-grant"},
		},
		{
			"jobs merge in do block",
			`do $$ begin merge into jobs j using jobs old on j.id = old.id when matched then update set ` +
				`task_type = 'email.v2'; end $$;`,
			[]string{"jobs-rewrite"},
		},
		{"pg_cron in do block", `do $$ begin create extension if not exists pg_cron; end $$;`, []string{"cron"}},
		{
			"index in nested do block",
			lockTimeout + `do $$ begin begin create index x on logs(id); end; end $$;`,
			[]string{"create-index-without-concurrently"},
		},
		{"message in do block", `do $$ begin raise notice 'create function manually, then update jobs'; end $$;`, nil},
		{
			"assignment in do block",
			`do $$ declare n bigint; begin n := cron.schedule('r', '0 1 * * *', 'select 1'); end $$;`,
			[]string{"cron"},
		},
		{
			"drops in do block",
			lockTimeout + `do $$ begin alter table logs drop column amount; create user tadoku_reader; end $$;`,
			[]string{"drop-column", "dropped-name-in-use", "role-or-grant"},
		},
		{
			"drop keyword-named column",
			lockTimeout + `alter table logs drop column position;`,
			[]string{"drop-column", "dropped-name-in-use"},
		},
		{
			"detach partition concurrently",
			`alter table logs detach partition logs_2020 concurrently;`,
			[]string{"non-transactional-without-header"},
		},
		{"unscannable do block", `do $$ begin raise notice 'open; end $$;`, []string{"unparsed-block"}},
		{
			"jobs read in do block",
			`do $$ begin if exists (select 1 from jobs) then raise exception 'jobs remain'; end if; end $$;`,
			nil,
		},
		{
			"jobs update",
			`update jobs set task_type = 'email.v2' where task_type = 'email.v1';`,
			[]string{"jobs-rewrite"},
		},
		{"jobs delete", `delete from data.jobs where status = 'failed';`, []string{"jobs-rewrite"}},
		{
			"jobs delete in cte",
			`with gone as (delete from jobs returning id) select count(*) from gone;`,
			[]string{"jobs-rewrite"},
		},
		{"jobs insert", `insert into jobs (task_type) values ('email.v1');`, nil},
		{
			"jobs upsert",
			`insert into jobs (id, task_type) values (1, 'a.v1') on conflict (id) do update set task_type = 'a.v2';`,
			[]string{"jobs-rewrite"},
		},
		{"jobs insert ignoring conflicts", `insert into jobs (id) values (1) on conflict do nothing;`, nil},
		{
			"jobs merge",
			`merge into jobs using logs on jobs.id = logs.id when matched then update set task_type = 'a.v2';`,
			[]string{"jobs-rewrite"},
		},
		{
			"function created in do block",
			`do $$ begin create or replace function f() returns int language sql as 'select 1'; end $$;`,
			[]string{"db-object"},
		},
		{
			"dynamic sql in do block",
			`do $$ begin execute 'create trigger t after insert on logs for each row execute function f()'; end $$;`,
			[]string{"dynamic-sql"},
		},
		{
			"dynamic loop in do block",
			`do $$ declare r record; begin for r in execute $q$select 1$q$ loop null; end loop; end $$;`,
			[]string{"dynamic-sql"},
		},
		{
			"dynamic jobs update in do block",
			`do $$ begin execute format('update jobs set payload = %L', '{}'); end $$;`,
			[]string{"dynamic-sql"},
		},
		{"other update", `update logs set amount = 1;`, nil},
		{
			"concurrent index in transaction",
			`begin; create index concurrently users_email on users(email); commit;`,
			[]string{"concurrently-inside-transaction"},
		},
		{
			"concurrent index after transaction",
			`begin; select 1; commit; create index concurrently users_email on users(email);`,
			[]string{"concurrently-inside-transaction"},
		},
		{
			"concurrent index with other statements",
			`create table x (id int); create index concurrently x_id on x(id);`,
			[]string{"concurrently-inside-transaction"},
		},
		{"reindex not concurrently", lockTimeout + `reindex (concurrently false) index users_email; select 1;`, nil},
		{
			"concurrent drop with other statements",
			`select 1; drop index concurrently users_email;`,
			[]string{"concurrently-inside-transaction"},
		},
		{
			"expression default",
			lockTimeout + `alter table users add column token text default lower('X');`,
			[]string{"add-column-expression-default"},
		},
		{"literal default", lockTimeout + `alter table users add column enabled boolean default true;`, nil},
		{
			"not null without default",
			lockTimeout + `alter table users add column name text not null;`,
			[]string{"add-column-not-null-without-default"},
		},
		{
			"primary key without default",
			lockTimeout + `alter table users add column id bigint primary key;`,
			[]string{"add-column-not-null-without-default"},
		},
		{
			"not null in multiple actions",
			lockTimeout + `alter table users add column bio text, add column name text not null;`,
			[]string{"add-column-not-null-without-default"},
		},
		{"not null with default", lockTimeout + `alter table users add column name text not null default 'x';`, nil},
		{
			"identity column",
			lockTimeout + `alter table users add column id bigint generated always as identity primary key;`,
			nil,
		},
		{
			"stored generated column",
			lockTimeout + `alter table users add column total int not null generated always as (a + b) stored;`,
			nil,
		},
		{"serial column", lockTimeout + `alter table users add column seq serial not null;`, nil},
		{"bigserial primary key", lockTimeout + `alter table users add column id bigserial primary key;`, nil},
		{"smallserial column", lockTimeout + `alter table users add column seq smallserial not null;`, nil},
		{
			"type change",
			lockTimeout + `alter table users alter column name type varchar(50);`,
			[]string{"alter-column-type"},
		},
		{
			"validating foreign key",
			lockTimeout + `alter table logs add constraint logs_user_fk foreign key (user_id) references users(id);`,
			[]string{"foreign-key-validates-immediately"},
		},
		{
			"unvalidated foreign key",
			lockTimeout + `alter table logs add constraint logs_user_fk foreign key (user_id) ` +
				`references users(id) not valid;`,
			nil,
		},
		{
			"validating check constraint",
			lockTimeout + `alter table logs add constraint logs_amount_positive check (amount > 0);`,
			[]string{"check-constraint-validates-immediately"},
		},
		{
			"unnamed validating check constraint",
			lockTimeout + `alter table logs add check (amount > 0);`,
			[]string{"check-constraint-validates-immediately"},
		},
		{
			"unvalidated check constraint",
			lockTimeout + `alter table logs add constraint logs_amount_positive check (amount > 0) not valid;`,
			nil,
		},
		{
			"inline check column",
			lockTimeout + `alter table logs add column amount int check (amount > 0);`,
			[]string{"check-constraint-validates-immediately"},
		},
		{
			"check constraint in do block",
			lockTimeout + `do $$ begin alter table logs add constraint logs_amount_positive ` +
				`check (amount > 0); end $$;`,
			[]string{"check-constraint-validates-immediately"},
		},
		{
			"create table check constraint",
			`create table logs (id bigint primary key, amount int check (amount > 0), ` +
				`constraint logs_id_positive check (id > 0));`,
			nil,
		},
		{"validate constraint", lockTimeout + `alter table logs validate constraint logs_user_fk;`, nil},
		{"set not null", lockTimeout + `alter table logs alter column user_id set not null;`, []string{"set-not-null"}},
		{"drop column", lockTimeout + `alter table logs drop column unused;`, []string{"drop-column"}},
		{
			"drop column still queried",
			lockTimeout + `alter table logs drop column old_value;`,
			[]string{"drop-column", "dropped-name-in-use"},
		},
		{
			"drop column named like an output alias",
			lockTimeout + `alter table logs drop column doubled;`,
			[]string{"drop-column"},
		},
		{
			"drop column queried on another table",
			lockTimeout + `alter table languages drop column old_value;`,
			[]string{"drop-column"},
		},
		{"drop table still queried", lockTimeout + `drop table users;`, []string{"dropped-name-in-use"}},
		{"drop unqueried table", lockTimeout + `drop table if exists archived_users;`, nil},
		{
			"rename queried table",
			lockTimeout + `alter table users rename to accounts;`,
			[]string{"rename", "dropped-name-in-use"},
		},
		{
			"rename queried column",
			lockTimeout + `alter table logs rename column old_value to amount;`,
			[]string{"rename", "dropped-name-in-use"},
		},
		{"rename", lockTimeout + `alter table archived_logs rename to old_logs;`, []string{"rename"}},
		{
			"unique constraint",
			lockTimeout + `alter table users add constraint users_email_unique unique (email);`,
			[]string{"unique-constraint"},
		},
		{
			"inline unique column",
			lockTimeout + `alter table users add column email text unique;`,
			[]string{"unique-constraint"},
		},
		{
			"inline foreign key column",
			lockTimeout + `alter table logs add column user_id bigint references users(id);`,
			[]string{"foreign-key-validates-immediately"},
		},
		{
			"unique using index",
			lockTimeout + `alter table users add constraint users_email_unique unique using index users_email_idx;`,
			nil,
		},
		{"truncate", lockTimeout + `truncate table logs;`, []string{"truncate"}},
		{"vacuum full", lockTimeout + `vacuum full logs;`, []string{"rewrite-command"}},
		{"vacuum full option", lockTimeout + `vacuum (full) logs;`, []string{"rewrite-command"}},
		{"vacuum full true", lockTimeout + `vacuum (full true) logs;`, []string{"rewrite-command"}},
		{"vacuum full 1", lockTimeout + `vacuum (full 1) logs;`, []string{"rewrite-command"}},
		{"vacuum full false", `vacuum (full false) logs;`, nil},
		{"vacuum full off", `vacuum (full off) logs;`, nil},
		{"vacuum full 0", `vacuum (full 0) logs;`, nil},
		{"cluster", lockTimeout + `cluster logs using logs_id_idx;`, []string{"rewrite-command"}},
		{
			"multiple actions",
			lockTimeout + `alter table logs add column token text default lower('X'), drop column unused;`,
			[]string{"add-column-expression-default", "drop-column"},
		},
		{"ordinary SQL", `create table users (id bigint primary key);`, nil},
	}
	queries, err := LoadQueries(queryDir(t, map[string]string{
		"logs/logs.sql": "-- name: ListLogs :many\n" +
			"select id, old_value, position, amount * 2 as doubled from logs where tenant = @tenant;\n",
		"users/users.sql": "-- name: FindUser :one\nselect name from users where id = sqlc.arg(id);\n",
	}))
	if err != nil {
		t.Fatal(err)
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			findings, err := Check("0200_change.up.sql", tt.sql, queries)
			if err != nil {
				t.Fatal(err)
			}
			if len(findings) != len(tt.want) {
				t.Fatalf("findings=%v, want rules %v", findings, tt.want)
			}
			for i, want := range tt.want {
				if findings[i].Rule != want {
					t.Errorf("finding %d rule=%q, want %q", i, findings[i].Rule, want)
				}
			}
		})
	}
}

func TestCheckReportsLineAndParseError(t *testing.T) {
	for sql, want := range map[string]int{
		lockTimeout + "\ncreate index users_email on users(email);":                    2,
		lockTimeout + "\n-- add an index\n\ncreate index users_email on users(email);": 4,
		"-- header\n/* block\ncomment */\nalter table users add column a int;":         4,
	} {
		findings, err := Check("0200_change.up.sql", sql, nil)
		if err != nil || len(findings) != 1 || findings[0].Line != want {
			t.Errorf("%q: findings=%v, err=%v; want one finding on line %d", sql, findings, err, want)
		}
	}
	_, err := Check("0200_change.up.sql", "alter table users add", nil)
	if err == nil || !strings.Contains(err.Error(), "syntax error") {
		t.Fatalf("parse error=%v, want syntax error", err)
	}
}

func TestCheckApprovesDBObjectsOnlyInTheirMigration(t *testing.T) {
	function := `create or replace function copy_production_platform_scoring(target_tenant text) returns void ` +
		`language sql as 'select 1';`
	qualified := `create function data.create_contest_round(round_number int, contest_year int) returns void ` +
		`language sql as 'select 1';`
	trigger := lockTimeout +
		`create constraint trigger leaderboard_versions_logs after insert on logs deferrable initially ` +
		`deferred for each row execute function leaderboard_versions_from_logs();`
	overload := `create function create_contest_round(skip boolean) returns int language sql as 'select 1';`
	tests := []struct {
		file, sql string
		want      int
	}{
		{"0069_copy_production_platform_scoring_tenant.up.sql", function, 0},
		{"0069_copy_production_platform_scoring_tenant.down.sql", function, 0},
		{"0004_automate_official_contest.up.sql", qualified, 0},
		{"0076_leaderboard_versions.up.sql", trigger, 0},
		{"0200_change.up.sql", function, 1},
		{"0200_change.up.sql", trigger, 1},
		{"0200_change.up.sql", overload, 1},
		{"0076_leaderboard_versions.up.sql", overload, 1},
	}
	for _, tt := range tests {
		findings, err := Check(tt.file, tt.sql, nil)
		if err != nil || len(findings) != tt.want {
			t.Errorf("%s %q: findings=%v, err=%v; want %d db-object finding(s)",
				tt.file, tt.sql, findings, err, tt.want)
		}
	}
}
