-- Adds a not valid check that log_created_at is set. Migration 0120 filled
-- every existing row and the application writes it on every new row. The
-- check is validated in migration 0122, outside this table lock. The valid
-- check keeps the column set without set not null, which scans the table.
begin;

set local lock_timeout = '5s';

alter table contest_logs
  add constraint contest_logs_log_created_at_not_null_check check (log_created_at is not null) not valid;

commit;
