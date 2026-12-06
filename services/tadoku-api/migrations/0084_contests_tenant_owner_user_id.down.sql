-- Run outside a transaction so writes can continue while the index drops.
-- If the drop is interrupted, inspect pg_indexes for 'contests_tenant_owner_user_id'.
-- To repair, rerun drop index concurrently if exists contests_tenant_owner_user_id;
drop index concurrently contests_tenant_owner_user_id;
