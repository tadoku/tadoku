-- Run outside a transaction so writes can continue while the index builds.
-- If creation fails, inspect pg_index.indisvalid for 'logs_official_board'.
-- To repair, drop an invalid index with drop index concurrently logs_official_board;
-- before retrying this migration.
-- The index answers the yearly and all-time filtered leaderboards and their
-- facets from the official logs alone.
create index concurrently logs_official_board
  on logs (tenant, year, user_id)
  include (language_code, log_activity_id, tags, score, computed_score)
  where eligible_official_leaderboard and deleted_at is null;
