-- Returns the check to not valid, as migration 0121 left it. Postgres can't
-- unvalidate a constraint, so it is dropped and added again.
begin;

set local lock_timeout = '5s';

alter table contest_logs drop constraint contest_logs_log_created_at_not_null_check;
alter table contest_logs
  add constraint contest_logs_log_created_at_not_null_check check (log_created_at is not null) not valid;

commit;
