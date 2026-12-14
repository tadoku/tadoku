begin;

set local lock_timeout = '5s';

-- Lock logs before contest_logs, the same order as the up migration and the log write paths.
alter table logs
  drop column tags;

alter table contest_logs
  drop constraint contest_logs_log_fkey,
  drop column log_deleted_at,
  drop column tags,
  drop column log_activity_id,
  drop column language_code,
  drop column user_id;

commit;
