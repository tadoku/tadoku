-- Brings every contest_logs copy in line with its log, as the application has
-- kept them since #2415, so the copies can become not null:
--   - user_id, language_code, log_activity_id and log_deleted_at follow the log
--     on every row;
--   - tags follow logs.tags on running contests and fill rows that have none;
--   - rows of a deleted account's frozen logs keep empty tags (decision 13).
-- Tags of an ended contest that are already set are frozen on purpose and are
-- never touched. A row that already matches is not updated, so a rerun changes
-- nothing.
-- It walks contest_logs once in key order. Each batch of 1000 rows is its own
-- transaction: it first locks the batch's contest_logs rows and their logs
-- with for update skip locked, and only then updates the rows it locked, by
-- key, from their logs in a second statement. Under read committed that
-- statement sees every edit committed before the lock, so it can't overwrite a
-- newer edit. Because it skips rows another transaction holds instead of
-- waiting, it can't deadlock with a write that locks contest_logs before logs,
-- as account deletion and detaching do. Skipped rows are left for a final
-- sweep, which retries until none is out of line.
-- The file is a single do block, so golang-migrate sends it as one statement
-- and the block can commit between batches. Run it as the owner of logs,
-- contests and contest_logs; their tenant_isolation policies accept only
-- tadoku.tenant, so a role they restrict would update one tenant or fail.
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
      inner join logs
        on logs.tenant = contest_logs.tenant
        and logs.id = contest_logs.log_id
      for update of contest_logs, logs skip locked
    ) as locked;

    update contest_logs
    set
      user_id = logs.user_id,
      language_code = logs.language_code,
      log_activity_id = logs.log_activity_id,
      log_deleted_at = logs.deleted_at,
      tags = case
        when logs.frozen_at is not null then '{}'
        when contest_logs.tags is null or contests.contest_end >= (now() at time zone 'utc')::date then logs.tags
        else contest_logs.tags
      end
    from unnest(locked_tenants, locked_contest_ids, locked_log_ids) as locked (tenant, contest_id, log_id), logs, contests
    where contest_logs.tenant = locked.tenant
      and contest_logs.contest_id = locked.contest_id
      and contest_logs.log_id = locked.log_id
      and logs.tenant = contest_logs.tenant
      and logs.id = contest_logs.log_id
      and contests.tenant = contest_logs.tenant
      and contests.id = contest_logs.contest_id
      and (
        (contest_logs.user_id, contest_logs.language_code, contest_logs.log_activity_id, contest_logs.log_deleted_at)
          is distinct from (logs.user_id, logs.language_code, logs.log_activity_id, logs.deleted_at)
        or contest_logs.tags is null
        or (logs.frozen_at is not null and contest_logs.tags is distinct from '{}')
        or (
          logs.frozen_at is null
          and contests.contest_end >= (now() at time zone 'utc')::date
          and contest_logs.tags is distinct from logs.tags
        )
      );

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
      inner join logs
        on logs.tenant = contest_logs.tenant
        and logs.id = contest_logs.log_id
      inner join contests
        on contests.tenant = contest_logs.tenant
        and contests.id = contest_logs.contest_id
      where (contest_logs.user_id, contest_logs.language_code, contest_logs.log_activity_id, contest_logs.log_deleted_at)
          is distinct from (logs.user_id, logs.language_code, logs.log_activity_id, logs.deleted_at)
        or contest_logs.tags is null
        or (logs.frozen_at is not null and contest_logs.tags is distinct from '{}')
        or (
          logs.frozen_at is null
          and contests.contest_end >= (now() at time zone 'utc')::date
          and contest_logs.tags is distinct from logs.tags
        )
      limit 1000
      for update of contest_logs, logs skip locked
    ) as locked;

    if locked_log_ids is null then
      exit when not exists (
        select 1
        from contest_logs
        inner join logs
          on logs.tenant = contest_logs.tenant
          and logs.id = contest_logs.log_id
        inner join contests
          on contests.tenant = contest_logs.tenant
          and contests.id = contest_logs.contest_id
        where (contest_logs.user_id, contest_logs.language_code, contest_logs.log_activity_id, contest_logs.log_deleted_at)
            is distinct from (logs.user_id, logs.language_code, logs.log_activity_id, logs.deleted_at)
          or contest_logs.tags is null
          or (logs.frozen_at is not null and contest_logs.tags is distinct from '{}')
          or (
            logs.frozen_at is null
            and contests.contest_end >= (now() at time zone 'utc')::date
            and contest_logs.tags is distinct from logs.tags
          )
      );
      -- Every remaining row is held by another transaction; retry until it is
      -- released, for at most 60 seconds of wall time.
      idle_since := coalesce(idle_since, clock_timestamp());
      if clock_timestamp() - idle_since > interval '60 seconds' then
        raise exception 'contest_logs copies backfill: rows stayed locked for 60 seconds';
      end if;
    else
      idle_since := null;

      update contest_logs
      set
        user_id = logs.user_id,
        language_code = logs.language_code,
        log_activity_id = logs.log_activity_id,
        log_deleted_at = logs.deleted_at,
        tags = case
          when logs.frozen_at is not null then '{}'
          when contest_logs.tags is null or contests.contest_end >= (now() at time zone 'utc')::date then logs.tags
          else contest_logs.tags
        end
      from unnest(locked_tenants, locked_contest_ids, locked_log_ids) as locked (tenant, contest_id, log_id), logs, contests
      where contest_logs.tenant = locked.tenant
        and contest_logs.contest_id = locked.contest_id
        and contest_logs.log_id = locked.log_id
        and logs.tenant = contest_logs.tenant
        and logs.id = contest_logs.log_id
        and contests.tenant = contest_logs.tenant
        and contests.id = contest_logs.contest_id
        and (
          (contest_logs.user_id, contest_logs.language_code, contest_logs.log_activity_id, contest_logs.log_deleted_at)
            is distinct from (logs.user_id, logs.language_code, logs.log_activity_id, logs.deleted_at)
          or contest_logs.tags is null
          or (logs.frozen_at is not null and contest_logs.tags is distinct from '{}')
          or (
            logs.frozen_at is null
            and contests.contest_end >= (now() at time zone 'utc')::date
            and contest_logs.tags is distinct from logs.tags
          )
        );
    end if;

    commit;
    perform pg_sleep(case when locked_log_ids is null then 1 else 0.1 end);
  end loop;
end
$$;
