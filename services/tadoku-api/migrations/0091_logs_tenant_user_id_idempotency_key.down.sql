-- Run outside a transaction so writes can continue while the index drops.
drop index concurrently logs_tenant_user_id_idempotency_key;
