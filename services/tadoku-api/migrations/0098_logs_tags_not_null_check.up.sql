-- Adds a not valid check that logs.tags is set. Migration 0097 filled every
-- existing row and the application writes it on every new log. The check is
-- validated in migration 0099, outside this table lock, and lets migration
-- 0100 set the column not null without scanning the table.
begin;

set local lock_timeout = '5s';

alter table logs
  add constraint logs_tags_not_null_check check (tags is not null) not valid;

commit;
