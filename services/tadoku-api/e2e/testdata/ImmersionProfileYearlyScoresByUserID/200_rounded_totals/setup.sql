insert into logs (user_id, language_code, log_activity_id, duration_seconds, computed_score, eligible_official_leaderboard, created_at)
select '11111111-1111-4111-8111-111111111111', 'jpn', 2, 60, 0.4, true, '2029-03-10'
from generate_series(1, 5000);
