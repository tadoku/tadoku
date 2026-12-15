-- Backfills logs.tags on logs written before the application kept it: the
-- log's log_tags rows sorted with collate "C", the order the application
-- sorts them in, or '{}' for a log without tags. Only null rows are updated,
-- so a rerun changes nothing.
-- Each batch of 1000 logs is its own transaction. It first locks its rows with
-- for update skip locked, as an edit locks its log, and only then reads their
-- tags in a second statement. Under read committed that statement sees every
-- edit committed before the lock, so it can't overwrite a newer edit's tags.
-- Rows an edit holds are skipped and picked up by a later batch.
-- The file is a single do block, so golang-migrate sends it as one statement
-- and the block can commit between batches. Run it as the owner of logs and
-- log_tags; their tenant_isolation policies accept only tadoku.tenant, so a
-- role they restrict would update one tenant or fail.
do $$
declare
  batch_tenants text[];
  batch_ids uuid[];
  idle_rounds integer := 0;
begin
  loop
    perform set_config('lock_timeout', '5s', true);
    perform set_config('tadoku.all_tenants', 'on', true);

    select array_agg(batch.tenant), array_agg(batch.id)
    into batch_tenants, batch_ids
    from (
      select logs.tenant, logs.id
      from logs
      where logs.tags is null
      limit 1000
      for update skip locked
    ) as batch;

    if batch_ids is null then
      exit when not exists (select 1 from logs where logs.tags is null);
      -- Every remaining null row is locked by another transaction; retry until
      -- it is released.
      idle_rounds := idle_rounds + 1;
      if idle_rounds > 60 then
        raise exception 'logs.tags backfill: rows stayed locked for 60 seconds';
      end if;
    else
      idle_rounds := 0;

      update logs
      set tags = coalesce(
        (
          select array_agg(log_tags.tag order by log_tags.tag collate "C")
          from log_tags
          where log_tags.tenant = logs.tenant
            and log_tags.log_id = logs.id
        ),
        '{}'
      )
      from unnest(batch_tenants, batch_ids) as batch (tenant, id)
      where logs.tenant = batch.tenant
        and logs.id = batch.id
        and logs.tags is null;
    end if;

    commit;
    -- Paces the write-ahead log for the single-node archiver, and waits longer
    -- when every remaining row was locked.
    perform pg_sleep(case when batch_ids is null then 1 else 0.1 end);
  end loop;
end
$$;
