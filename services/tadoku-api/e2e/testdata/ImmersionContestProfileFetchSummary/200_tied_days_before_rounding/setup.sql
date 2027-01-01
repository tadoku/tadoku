insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Stored Reader', '2026-01-01', '2026-09-13'),
  ('44444444-4444-4444-8444-444444444444', 'Reader Two', '2026-01-01', '2026-01-01'),
  ('99999999-9999-4999-8999-999999999999', 'Owner', '2026-01-01', '2026-01-01');
insert into contests (id, owner_user_id, owner_user_display_name, "private", contest_start, contest_end, registration_end, title, language_code_allow_list, activity_type_id_allow_list, official, created_at, updated_at) values
  ('f1111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999999', 'stale', false, '2025-12-01', '2026-09-30', '2026-08-31', 'Tied days', '{jpn,eng}', '{1,2}', true, '2026-01-01', '2026-01-01');
insert into contest_registrations (id, contest_id, user_id, language_codes, created_at, updated_at) values
  ('e1111111-1111-4111-8111-111111111111', 'f1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '{jpn,eng}', '2026-01-01', '2026-01-01');
insert into logs (id, user_id, language_code, log_activity_id, duration_seconds, computed_score, eligible_official_leaderboard, created_at, updated_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 60, 2048, false, '2026-01-01', '2026-01-01'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 60, 0.06666667, false, '2026-01-01', '2026-01-01'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000003', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 60, 0.06666667, false, '2026-01-01', '2026-01-01'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000004', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 60, 2048, false, '2026-01-02', '2026-01-02'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000005', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 60, 0.06666667, false, '2026-01-02', '2026-01-02'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000006', '11111111-1111-4111-8111-111111111111', 'jpn', 2, 60, 0.06666667, false, '2026-01-02', '2026-01-02');

insert into contest_logs (contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, log_created_at)
select 'f1111111-1111-4111-8111-111111111111', id, duration_seconds, computed_score, user_id, language_code, log_activity_id, created_at
from logs;
