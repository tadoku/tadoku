-- Run outside a transaction so writes can continue while the index builds.
-- If creation fails, inspect pg_index.indisvalid for 'contest_logs_board'.
-- To repair, drop an invalid index with drop index concurrently contest_logs_board;
-- before retrying this migration.
-- The index answers a contest's filtered leaderboard and its facets from the
-- copies alone, without joining logs.
create index concurrently contest_logs_board
  on contest_logs (tenant, contest_id)
  include (user_id, language_code, log_activity_id, tags, score, computed_score)
  where log_deleted_at is null;
