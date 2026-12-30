select
  (select eligible_official_leaderboard from logs where id = 'd4444444-4444-4444-8444-444444444444') as eligible,
  (select json_agg(json_build_array(user_id, target_user_id, action, metadata, created_at))
   from moderation_audit_log) as audit;
