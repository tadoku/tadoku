-- Run outside a transaction so writes can continue while the index builds.
-- If creation fails, inspect pg_index.indisvalid for 'logs_tenant_user_id_idempotency_key'.
-- To repair, drop an invalid index with drop index concurrently logs_tenant_user_id_idempotency_key;
-- before retrying this migration.
-- The index allows one live log per owner and key. A deleted log leaves it, so
-- its key can be used again.
create unique index concurrently logs_tenant_user_id_idempotency_key
  on logs (tenant, user_id, idempotency_key)
  where idempotency_key is not null and deleted_at is null;
