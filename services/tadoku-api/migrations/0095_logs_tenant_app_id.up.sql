-- Run outside a transaction so writes can continue while the index builds.
-- If creation fails, inspect pg_index.indisvalid for 'logs_tenant_app_id'.
-- To repair, drop an invalid index with drop index concurrently logs_tenant_app_id;
-- before retrying this migration.
-- The index finds one app's logs for moderation, and the logs to clear when an
-- app is deleted.
create index concurrently logs_tenant_app_id
  on logs (tenant, app_id)
  where app_id is not null;
