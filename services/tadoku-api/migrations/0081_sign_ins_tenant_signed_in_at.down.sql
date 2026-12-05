-- Run outside a transaction so writes can continue while the index drops.
-- If the drop is interrupted, inspect pg_indexes for 'sign_ins_tenant_signed_in_at'.
-- To repair, rerun drop index concurrently if exists sign_ins_tenant_signed_in_at;
drop index concurrently sign_ins_tenant_signed_in_at;
