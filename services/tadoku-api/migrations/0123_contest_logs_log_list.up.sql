-- Run outside a transaction so writes can continue while the index builds.
-- If creation fails, inspect pg_index.indisvalid for 'contest_logs_log_list'.
-- To repair, drop an invalid index with drop index concurrently contest_logs_log_list;
-- before retrying this migration.
-- The index answers a contest's log list filters and count from the copies
-- alone, in the list's order, without joining logs. It covers deleted logs, which
-- the list can include.
create index concurrently contest_logs_log_list
  on contest_logs (tenant, contest_id, log_created_at desc, log_id desc)
  include (user_id, language_code, log_activity_id, tags, log_deleted_at);
