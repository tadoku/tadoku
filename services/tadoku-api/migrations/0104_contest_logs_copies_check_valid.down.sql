-- Returns the check to not valid, as migration 0103 left it. Postgres can't
-- unvalidate a constraint, so it is dropped and added again.
begin;

set local lock_timeout = '5s';

alter table contest_logs drop constraint contest_logs_copies_not_null_check;
alter table contest_logs
  add constraint contest_logs_copies_not_null_check check (
    user_id is not null
    and language_code is not null
    and log_activity_id is not null
    and tags is not null
  ) not valid;

commit;
