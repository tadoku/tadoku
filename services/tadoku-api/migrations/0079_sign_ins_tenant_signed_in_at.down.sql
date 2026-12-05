-- Run outside a transaction so writes can continue while the index drops.
drop index concurrently sign_ins_tenant_signed_in_at;
