## Standalone migrations

Every migration ships in its own pull request; `tools/ci/check_standalone_migrations.sh`
enforces it.

## Scheduled official contests

Production runs `pg_cron` 1.6 in the `tadoku` application database. The jobs
are configured outside migrations because their setup needs administrative
credentials. They call `data.create_contest_round` from migration `0004`; keep
that function.

Use the direct PostgreSQL port 5432 for this work, not PgBouncer on 6432. Cron
executes as `postgres` with GMT schedules. When updating a job's command, keep
its schedule, database, username and active state.

A new round takes the owner of the tenant's latest official round that is not
deleted. The job fails, with the error in `cron.job_run_details`, when there is
no such round or when the insert fails. An administrator creates a tenant's
first official round in the app. Manual round creation must set the
transaction-local tenant first, as each command below does within one implicit
transaction.

```sql
insert into cron.job (schedule, command, nodename, nodeport, database, username)
values
  -- Round 1: Dec 21 @ 01:00 for next year
  (
    '0 1 21 12 *',
    $$select set_config('tadoku.tenant', 'tadoku/prod', true); select data.create_contest_round(1, extract(year from current_date)::int + 1);$$,
    'localhost',
    5432,
    'tadoku',
    'postgres'
  ),

  -- Round 2: Feb 21 @ 01:00 for this year
  (
    '0 1 21 2 *',
    $$select set_config('tadoku.tenant', 'tadoku/prod', true); select data.create_contest_round(2, extract(year from current_date)::int);$$,
    'localhost',
    5432,
    'tadoku',
    'postgres'
  ),

  -- Round 3: Apr 21 @ 01:00
  (
    '0 1 21 4 *',
    $$select set_config('tadoku.tenant', 'tadoku/prod', true); select data.create_contest_round(3, extract(year from current_date)::int);$$,
    'localhost',
    5432,
    'tadoku',
    'postgres'
  ),

  -- Round 4: Jun 21 @ 01:00
  (
    '0 1 21 6 *',
    $$select set_config('tadoku.tenant', 'tadoku/prod', true); select data.create_contest_round(4, extract(year from current_date)::int);$$,
    'localhost',
    5432,
    'tadoku',
    'postgres'
  ),

  -- Round 5: Aug 21 @ 01:00
  (
    '0 1 21 8 *',
    $$select set_config('tadoku.tenant', 'tadoku/prod', true); select data.create_contest_round(5, extract(year from current_date)::int);$$,
    'localhost',
    5432,
    'tadoku',
    'postgres'
  ),

  -- Round 6: Oct 21 @ 01:00
  (
    '0 1 21 10 *',
    $$select set_config('tadoku.tenant', 'tadoku/prod', true); select data.create_contest_round(6, extract(year from current_date)::int);$$,
    'localhost',
    5432,
    'tadoku',
    'postgres'
  );
```
