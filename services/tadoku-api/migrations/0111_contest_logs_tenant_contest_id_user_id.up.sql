-- Run outside a transaction so writes can continue while the index builds.
-- If creation fails, inspect pg_index.indisvalid for 'contest_logs_tenant_contest_id_user_id'.
-- To repair, drop an invalid index with drop index concurrently contest_logs_tenant_contest_id_user_id;
-- before retrying this migration.
-- The index finds one user's logs in a contest without reading the whole contest.
create index concurrently contest_logs_tenant_contest_id_user_id
  on contest_logs (tenant, contest_id, user_id);
