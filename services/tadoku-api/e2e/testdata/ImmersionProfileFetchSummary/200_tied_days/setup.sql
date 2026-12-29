insert into users (id, display_name, created_at, updated_at)
values ('11111111-1111-4111-8111-111111111111', 'Reader', '2026-01-01', '2026-01-01');

insert into logs (id, user_id, language_code, log_activity_id, duration_seconds, computed_score, eligible_official_leaderboard, created_at, updated_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 210, 0.7, false, '2026-01-01', '2026-01-01'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 180, 0.6, false, '2026-01-02', '2026-01-02'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000003', '11111111-1111-4111-8111-111111111111', 'jpn', 2, 15, 0.1, false, '2026-01-02', '2026-01-02');
