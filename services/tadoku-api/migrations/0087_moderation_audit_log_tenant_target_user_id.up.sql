-- Run outside a transaction so writes can continue while the index builds.
-- If creation fails, inspect pg_index.indisvalid for 'moderation_audit_log_tenant_target_user_id'.
-- To repair, drop an invalid index with drop index concurrently moderation_audit_log_tenant_target_user_id;
-- before retrying this migration.
create index concurrently moderation_audit_log_tenant_target_user_id
  on moderation_audit_log (tenant, target_user_id, created_at desc);
