insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Cedar', '2026-01-01', '2026-01-01'),
  ('22222222-2222-4222-8222-222222222222', 'Able', '2026-01-01', '2026-01-01'),
  ('33333333-3333-4333-8333-333333333333', 'Baker', '2026-01-01', '2026-01-01');

-- Five and nine minutes tie with fourteen. A difference in the fourth decimal still counts.
insert into logs (user_id, language_code, log_activity_id, duration_seconds, computed_score, eligible_official_leaderboard, created_at) values
  ('11111111-1111-4111-8111-111111111111', 'jpn', 2, 300, 2, true, '2026-02-01'),
  ('11111111-1111-4111-8111-111111111111', 'jpn', 2, 540, 3.6000001, true, '2026-02-02'),
  ('22222222-2222-4222-8222-222222222222', 'jpn', 2, 840, 5.6, true, '2026-02-03'),
  ('33333333-3333-4333-8333-333333333333', 'jpn', 2, 840, 5.6001, true, '2026-02-04');
