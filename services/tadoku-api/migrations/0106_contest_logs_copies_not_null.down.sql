-- Returns the copies to the state migration 0105 leaves them in: nullable, with
-- no default, and a valid check that they are set.
begin;

set local lock_timeout = '5s';

alter table contest_logs
  add constraint contest_logs_copies_not_null_check check (
    user_id is not null
    and language_code is not null
    and log_activity_id is not null
    and tags is not null
  ) not valid;
alter table contest_logs validate constraint contest_logs_copies_not_null_check;
alter table contest_logs
  alter column user_id drop not null,
  alter column language_code drop not null,
  alter column log_activity_id drop not null,
  alter column tags drop not null;
alter table contest_logs alter column tags drop default;

commit;
