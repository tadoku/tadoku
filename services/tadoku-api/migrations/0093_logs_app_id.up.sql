-- Records the OAuth app that created a log through the API; null for a log
-- created on the website. Deleting the app clears the column and keeps the log.
-- The foreign key is validated in migration 0094, outside this table lock.
begin;

set local lock_timeout = '5s';

alter table logs
  add column app_id uuid,
  add constraint logs_app_fkey foreign key (tenant, app_id)
  references oauth_apps (tenant, id) on delete set null (app_id)
  not valid;

commit;
