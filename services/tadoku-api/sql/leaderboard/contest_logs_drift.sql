-- Reports stale contest_logs copies and logs whose tags differ from log_tags. Logs outside contests have a null
-- contest_id. No rows means no drift. The report includes only ids and the fields that drifted.
--
-- Run it after every deploy that touches a log write path, and whenever in doubt, in a read-only session. Row
-- security limits the application role to one tenant, so check every tenant as the table owner or another role that
-- bypasses row security:
--   PGOPTIONS="-c default_transaction_read_only=on -c tadoku.drift_as_of=$(date -u +%F)" psql -X -v ON_ERROR_STOP=1 \
--     -f services/tadoku-api/sql/leaderboard/contest_logs_drift.sql
-- As the application role, check one tenant by adding -c tadoku.tenant=<tenant> to PGOPTIONS.
-- tadoku.drift_as_of is the business day (UTC) that decides which contests are still running; it is required, so
-- the caller binds the day as the application does, and tests bind their own.
--
-- Every row's owner, language, activity, deletion and creation time copies match its log, which must exist, and the
-- log's tags match its log_tags. Uncorrected rows in running contests follow the profile tags. Corrected and ended
-- entries keep their own tags. A deleted account's rows carry no tags.
with window_bound as (
  select current_setting('tadoku.drift_as_of')::date as earliest_unfinished_contest_end
), compared as (
  select
    coalesce(contest_logs.tenant, logs.tenant) as tenant,
    contest_logs.contest_id,
    coalesce(contest_logs.log_id, logs.id) as log_id,
    array_remove(array[
      case
        when logs.id is null then 'missing log'
      end,
      case
        when (contest_logs.user_id, contest_logs.language_code, contest_logs.log_activity_id, contest_logs.log_deleted_at)
          is distinct from (logs.user_id, logs.language_code, logs.log_activity_id, logs.deleted_at)
          and contest_logs.log_id is not null
          then 'owner, language, activity or deletion'
      end,
      case
        when contest_logs.log_created_at is distinct from logs.created_at
          and contest_logs.log_id is not null
          then 'creation time'
      end,
      case
        when logs.tags is distinct from (
          select coalesce(array_agg(log_tags.tag::text order by log_tags.tag collate "C"), '{}')
          from log_tags
          where log_tags.tenant = logs.tenant
            and log_tags.log_id = logs.id
        ) then 'log tags'
      end,
      case
        when logs.frozen_at is null
          and contest_logs.corrected_at is null
          and contests.contest_end >= window_bound.earliest_unfinished_contest_end
          and contest_logs.tags is distinct from logs.tags
          then 'running contest tags'
      end,
      case
        when contest_logs.log_id is not null
          and logs.frozen_at is not null
          and contest_logs.tags is distinct from '{}'
          then 'deleted account tags'
      end
    ], null) as drifted
  from contest_logs
  inner join contests on contests.tenant = contest_logs.tenant
    and contests.id = contest_logs.contest_id
  full join logs on logs.tenant = contest_logs.tenant
    and logs.id = contest_logs.log_id
  cross join window_bound
)
select tenant, contest_id, log_id, drifted
from compared
where cardinality(drifted) > 0
order by tenant, contest_id, log_id;
