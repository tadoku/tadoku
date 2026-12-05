-- Run outside a transaction so writes can continue while the index drops.
-- If the drop fails, inspect pg_indexes for 'moderation_audit_log_tenant_target_user_id'.
-- To repair, rerun this migration; it also drops an index a failed drop left invalid.
drop index concurrently moderation_audit_log_tenant_target_user_id;
