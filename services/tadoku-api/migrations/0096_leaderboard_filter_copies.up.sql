-- Adds the copies the filtered leaderboards read next to each score: the
-- sorted tag array on logs, and the log's owner, language, activity, tags and
-- deletion time on contest_logs. All are nullable until the application writes
-- them and the backfills fill the existing rows; later migrations make all but
-- log_deleted_at not null, which stays null while the log is live. No trigger
-- writes them: the log write paths in features/logs do.
-- The foreign key lets a hard-deleted log take its contest_logs rows with it,
-- as log_tags already does. Production has no orphan rows, so it is validated
-- later, outside this table lock.
begin;

set local lock_timeout = '5s';

alter table logs
  add column tags text[];

alter table contest_logs
  add column user_id uuid,
  add column language_code varchar(10),
  add column log_activity_id smallint,
  add column tags text[],
  add column log_deleted_at timestamp,
  add constraint contest_logs_log_fkey
  foreign key (tenant, log_id) references logs (tenant, id) on delete cascade not valid;

commit;
