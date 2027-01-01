package migrationsafety_test

import (
	"testing"

	"github.com/tadoku/tadoku/tools/ci/migrationsafety"
)

const concurrentHeader = "-- Run outside a transaction so writes continue while the index builds.\n" +
	"-- If it fails, inspect pg_index.indisvalid and repair by dropping the invalid index.\n"

func TestCheckLockSafety(t *testing.T) {
	tests := []struct {
		name string
		sql  string
		want []string
	}{
		{
			"alter table without lock_timeout",
			`alter table users add column enabled boolean default true;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"alter table with set local lock_timeout",
			`begin; set local lock_timeout = '5s'; alter table users add column enabled boolean default true; commit;`,
			nil,
		},
		{
			"alter table with integer lock_timeout",
			`set lock_timeout = 5000; alter table users add column enabled boolean default true;`,
			nil,
		},
		{
			"alter table with set_config lock_timeout",
			`begin; select set_config('lock_timeout', '5s', true); ` +
				`alter table users add column enabled boolean default true; commit;`,
			nil,
		},
		{
			"alter table with zero lock_timeout",
			`begin; set local lock_timeout = '0s'; alter table users add column enabled boolean default true; commit;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"alter table with numeric zero lock_timeout",
			`set lock_timeout = 0; alter table users add column enabled boolean default true;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"alter table with default lock_timeout",
			`set lock_timeout = default; alter table users add column enabled boolean default true;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"alter table after reset lock_timeout",
			`set lock_timeout = '5s'; reset lock_timeout; alter table users add column enabled boolean default true;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"alter table in second transaction after set local",
			`begin; set local lock_timeout = '5s'; alter table users add column a int; commit; ` +
				`begin; alter table users add column b int; commit;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"alter table in second transaction with session set",
			`begin; set lock_timeout = '5s'; alter table users add column a int; commit; ` +
				`begin; alter table users add column b int; commit;`,
			nil,
		},
		{
			"lock_timeout set after alter table",
			`alter table users add column a int; set local lock_timeout = '5s';`,
			[]string{"missing-lock-timeout"},
		},
		{
			"set_config inside filtered query does not count",
			`select set_config('lock_timeout', '5s', true) from users where false; alter table users add column a int;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"blocking index without lock_timeout",
			`create index users_email on users(email);`,
			[]string{"missing-lock-timeout", "create-index-without-concurrently"},
		},
		{
			"drop table without lock_timeout",
			`drop table if exists archived_users;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"lock table without lock_timeout",
			`lock table users in share mode;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"do block alter without lock_timeout",
			`do $$ begin alter table users add column a int; end $$;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"do block alter with inner set_config",
			`do $$ begin perform set_config('lock_timeout', '5s', true); alter table users add column a int; end $$;`,
			nil,
		},
		{
			"do block alter with outer lock_timeout",
			`begin; set local lock_timeout = '5s'; do $$ begin alter table users add column a int; end $$; commit;`,
			nil,
		},
		{
			"concurrent index needs no lock_timeout",
			concurrentHeader + `create index concurrently users_email on users(email);`,
			nil,
		},
		{
			"full-table update after alter table in same transaction",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; update logs set x = 1; commit;`,
			[]string{"backfill-under-lock"},
		},
		{
			"filtered backfill update after alter table in same transaction",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; ` +
				`update logs set x = 1 where x is null; commit;`,
			[]string{"backfill-under-lock"},
		},
		{
			"implicit transaction update after alter table",
			`set local lock_timeout = '5s'; alter table logs add column x int; update logs set x = 1;`,
			[]string{"backfill-under-lock"},
		},
		{
			"insert select after alter table in same transaction",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; ` +
				`insert into archive_logs select * from logs; commit;`,
			[]string{"backfill-under-lock"},
		},
		{
			"create table as after alter table in same transaction",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; ` +
				`create table logs_copy as select * from logs; commit;`,
			[]string{"backfill-under-lock"},
		},
		{
			"do block update after alter table in same transaction",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; ` +
				`do $$ begin update logs set x = 1; end $$; commit;`,
			[]string{"backfill-under-lock"},
		},
		{
			"update in separate transaction after commit",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; commit; ` +
				`begin; update logs set x = 1; commit;`,
			nil,
		},
		{
			"update before alter table",
			`begin; set local lock_timeout = '5s'; update logs set amount = 1; ` +
				`alter table logs add column x int; commit;`,
			nil,
		},
		{
			"insert values after alter table is not a backfill",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; ` +
				`insert into settings (k, v) values ('a', 'b'); commit;`,
			nil,
		},
		{
			"set local lock_timeout before begin does not apply inside begin",
			`set local lock_timeout = '5s'; begin; alter table users add column a int; commit;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"session set rolled back does not survive into next transaction",
			`begin; set lock_timeout = '5s'; rollback; begin; alter table users add column a int; commit;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"sub-millisecond lock_timeout rounds to disabled",
			`set local lock_timeout = '1us'; alter table users add column a int;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"select set_config with limit 0 does not count",
			`select set_config('lock_timeout', '5s', true) limit 0; alter table users add column a int;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"conditional set_config in do block does not protect later alter",
			`do $$ begin if false then perform set_config('lock_timeout', '5s', true); end if; ` +
				`alter table users add column a int; end $$;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"conditional commit in do block does not clear alter lock",
			`do $$ begin perform set_config('lock_timeout', '5s', true); alter table logs add column x int; ` +
				`if false then commit; end if; update logs set x = 1; end $$;`,
			[]string{"backfill-under-lock"},
		},
		{
			"unconditional commit in do block clears alter lock",
			`do $$ begin perform set_config('lock_timeout', '5s', true); alter table logs add column x int; ` +
				`commit; update logs set x = 1; end $$;`,
			nil,
		},
		{
			"unconditional commit in do block clears local lock_timeout",
			`do $$ begin perform set_config('lock_timeout', '5s', true); alter table logs add column x int; ` +
				`commit; alter table logs add column y int; end $$;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"alter inside conditional branch followed by update",
			`do $$ begin perform set_config('lock_timeout', '5s', true); ` +
				`if true then alter table logs add column x int; end if; update logs set x = 1; end $$;`,
			[]string{"backfill-under-lock"},
		},
		{
			"rollback to savepoint does not release alter lock",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; ` +
				`savepoint sp; rollback to savepoint sp; update logs set x = 1; commit;`,
			[]string{"backfill-under-lock"},
		},
		{
			"merge after alter table in same transaction",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; ` +
				`merge into logs using other on logs.id = other.id when matched then update set x = 1; commit;`,
			[]string{"backfill-under-lock"},
		},
		{
			"select into after alter table in same transaction",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; ` +
				`select * into logs_copy from logs; commit;`,
			[]string{"backfill-under-lock"},
		},
		{
			"create table as with no data is not a backfill",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; ` +
				`create table logs_copy as select * from logs with no data; commit;`,
			nil,
		},
		{
			"update inside cte after alter table in same transaction",
			`begin; set local lock_timeout = '5s'; alter table logs add column x int; ` +
				`with u as (update logs set x = 1 returning id) select count(*) from u; commit;`,
			[]string{"backfill-under-lock"},
		},
		{
			"create table with foreign key without lock_timeout",
			`create table child (id bigint primary key, user_id bigint references users(id));`,
			[]string{"missing-lock-timeout"},
		},
		{
			"create table with foreign key and lock_timeout",
			`begin; set local lock_timeout = '5s'; ` +
				`create table child (id bigint primary key, user_id bigint references users(id)); commit;`,
			nil,
		},
		{
			"refresh materialized view without concurrently or lock_timeout",
			`refresh materialized view mv_stats;`,
			[]string{"missing-lock-timeout"},
		},
		{
			"refresh materialized view concurrently needs no lock_timeout",
			`refresh materialized view concurrently mv_stats;`,
			nil,
		},
		{
			"loop in do block with per-batch set_config and commit",
			`do $$ begin loop perform set_config('lock_timeout', '5s', true); ` +
				`update logs set amount = 1 where false; commit; exit; end loop; end $$;`,
			nil,
		},
		{
			"reset in if branch does not break else branch",
			`do $$ begin perform set_config('lock_timeout', '5s', true); ` +
				`if false then reset lock_timeout; else alter table users add column a int; end if; end $$;`,
			nil,
		},
		{
			"rename column followed by update in same transaction",
			`begin; set local lock_timeout = '5s'; alter table logs rename column a to b; ` +
				`update logs set b = 1; commit;`,
			[]string{"rename", "backfill-under-lock"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			findings, err := migrationsafety.Check("0200_change.up.sql", tt.sql, nil)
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
