-- Run outside a transaction so writes can continue while the index builds.
-- If creation fails, inspect pg_index.indisvalid for 'contests_tenant_owner_user_id'.
-- Drop an invalid index with drop index concurrently contests_tenant_owner_user_id;
-- before retrying this migration after the reviewed metadata repair.
create index concurrently contests_tenant_owner_user_id
  on contests (tenant, owner_user_id);
