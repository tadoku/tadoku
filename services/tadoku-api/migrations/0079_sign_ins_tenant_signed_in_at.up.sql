-- Run outside a transaction so writes can continue while the index builds.
-- If creation fails, inspect pg_index.indisvalid for 'sign_ins_tenant_signed_in_at'.
-- Drop an invalid index with drop index concurrently sign_ins_tenant_signed_in_at;
-- before retrying this migration after the reviewed metadata repair.
create index concurrently sign_ins_tenant_signed_in_at
  on sign_ins (tenant, signed_in_at);
