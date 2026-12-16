-- Makes the four contest_logs copies not null, with an empty array as the
-- default for tags. The check migration 0104 validated proves no row is
-- null, so set not null skips the table scan; the check is then redundant and
-- dropped.
begin;

set local lock_timeout = '5s';

alter table contest_logs alter column tags set default '{}';
alter table contest_logs
  alter column user_id set not null,
  alter column language_code set not null,
  alter column log_activity_id set not null,
  alter column tags set not null;
alter table contest_logs drop constraint contest_logs_copies_not_null_check;

commit;
