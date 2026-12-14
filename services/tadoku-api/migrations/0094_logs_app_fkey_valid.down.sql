-- Returns the foreign key to the unvalidated state migration 0093 leaves it in.
begin;

set local lock_timeout = '5s';

alter table logs drop constraint logs_app_fkey;
alter table logs
  add constraint logs_app_fkey foreign key (tenant, app_id)
  references oauth_apps (tenant, id) on delete set null (app_id)
  not valid;

commit;
