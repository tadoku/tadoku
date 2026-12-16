-- Adds a not valid check that the four contest_logs copies are set. Migration
-- 0102 filled every existing row and the application writes them on every new
-- row. The check is validated in migration 0104, outside this table lock, and
-- lets migration 0106 set the columns not null without scanning the table.
-- log_deleted_at stays nullable: it is null while the log is live.
begin;

set local lock_timeout = '5s';

alter table contest_logs
  add constraint contest_logs_copies_not_null_check check (
    user_id is not null
    and language_code is not null
    and log_activity_id is not null
    and tags is not null
  ) not valid;

commit;
