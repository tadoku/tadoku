-- Fills contest_logs.log_created_at from logs.created_at on the rows written
-- before the application copied it. logs.created_at never changes and new rows
-- already carry the copy, so a row that is set stays correct and a rerun
-- changes nothing.
-- It walks contest_logs once in key order. Each batch of 1000 rows is its own
-- transaction: it locks the batch's unset rows with for update skip locked and
-- updates only the rows it locked, so it never waits on, or deadlocks with, a
-- write that holds one. Skipped rows are left for a final sweep, which retries
-- until none is unset. No trigger watches the column, so leaderboard versions
-- stay as they are.
-- The file is a single do block, so golang-migrate sends it as one statement
-- and the block can commit between batches. Run it as the owner of
-- contest_logs; its tenant_isolation policy accepts only tadoku.tenant, so a
-- role it restricts would update one tenant or fail.
do $$
declare
  last_tenant text := '';
  last_contest_id uuid := '00000000-0000-0000-0000-000000000000';
  last_log_id uuid := '00000000-0000-0000-0000-000000000000';
  batch_tenants text[];
  batch_contest_ids uuid[];
  batch_log_ids uuid[];
  locked_tenants text[];
  locked_contest_ids uuid[];
  locked_log_ids uuid[];
  idle_since timestamptz;
begin
  -- One pass in key order over the unique index contest_logs_tenant_contest_id_log_id.
  loop
    perform set_config('lock_timeout', '5s', true);
    perform set_config('tadoku.all_tenants', 'on', true);

    select
      array_agg(page.tenant order by page.tenant, page.contest_id, page.log_id),
      array_agg(page.contest_id order by page.tenant, page.contest_id, page.log_id),
      array_agg(page.log_id order by page.tenant, page.contest_id, page.log_id)
    into batch_tenants, batch_contest_ids, batch_log_ids
    from (
      select contest_logs.tenant, contest_logs.contest_id, contest_logs.log_id
      from contest_logs
      where (contest_logs.tenant, contest_logs.contest_id, contest_logs.log_id)
        > (last_tenant, last_contest_id, last_log_id)
      order by contest_logs.tenant, contest_logs.contest_id, contest_logs.log_id
      limit 1000
    ) as page;

    exit when batch_log_ids is null;
    last_tenant := batch_tenants[array_length(batch_tenants, 1)];
    last_contest_id := batch_contest_ids[array_length(batch_contest_ids, 1)];
    last_log_id := batch_log_ids[array_length(batch_log_ids, 1)];

    select array_agg(locked.tenant), array_agg(locked.contest_id), array_agg(locked.log_id)
    into locked_tenants, locked_contest_ids, locked_log_ids
    from (
      select contest_logs.tenant, contest_logs.contest_id, contest_logs.log_id
      from unnest(batch_tenants, batch_contest_ids, batch_log_ids) as batch (tenant, contest_id, log_id)
      inner join contest_logs
        on contest_logs.tenant = batch.tenant
        and contest_logs.contest_id = batch.contest_id
        and contest_logs.log_id = batch.log_id
      where contest_logs.log_created_at is null
      for update of contest_logs skip locked
    ) as locked;

    update contest_logs
    set log_created_at = logs.created_at
    from unnest(locked_tenants, locked_contest_ids, locked_log_ids) as locked (tenant, contest_id, log_id), logs
    where contest_logs.tenant = locked.tenant
      and contest_logs.contest_id = locked.contest_id
      and contest_logs.log_id = locked.log_id
      and logs.tenant = contest_logs.tenant
      and logs.id = contest_logs.log_id;

    commit;
    -- Paces the write-ahead log for the single-node archiver.
    perform pg_sleep(0.1);
  end loop;

  -- Sweep the rows another transaction held during the pass.
  loop
    perform set_config('lock_timeout', '5s', true);
    perform set_config('tadoku.all_tenants', 'on', true);

    select array_agg(locked.tenant), array_agg(locked.contest_id), array_agg(locked.log_id)
    into locked_tenants, locked_contest_ids, locked_log_ids
    from (
      select contest_logs.tenant, contest_logs.contest_id, contest_logs.log_id
      from contest_logs
      where contest_logs.log_created_at is null
      limit 1000
      for update of contest_logs skip locked
    ) as locked;

    if locked_log_ids is null then
      exit when not exists (select 1 from contest_logs where contest_logs.log_created_at is null);
      -- Every remaining row is held by another transaction; retry until it is
      -- released, for at most 60 seconds of wall time.
      idle_since := coalesce(idle_since, clock_timestamp());
      if clock_timestamp() - idle_since > interval '60 seconds' then
        raise exception 'contest_logs log_created_at backfill: rows stayed locked for 60 seconds';
      end if;
    else
      idle_since := null;

      update contest_logs
      set log_created_at = logs.created_at
      from unnest(locked_tenants, locked_contest_ids, locked_log_ids) as locked (tenant, contest_id, log_id), logs
      where contest_logs.tenant = locked.tenant
        and contest_logs.contest_id = locked.contest_id
        and contest_logs.log_id = locked.log_id
        and logs.tenant = contest_logs.tenant
        and logs.id = contest_logs.log_id;
    end if;

    commit;
    perform pg_sleep(case when locked_log_ids is null then 1 else 0.1 end);
  end loop;
end
$$;
