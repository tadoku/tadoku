-- Reader One on a running contest's leaderboard. The users row matches the account cast, which runs after this file.
insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Reader One', '2025-01-01 00:00:00Z', '2025-01-01 00:00:00Z');

insert into contests (
  id, owner_user_id, owner_user_display_name, private, contest_start, contest_end, registration_end, title,
  language_code_allow_list, activity_type_id_allow_list, official, created_at, updated_at
) values
  ('f0000000-0000-4000-8000-0000000000c1', '11111111-1111-4111-8111-111111111111', 'Reader One', false, '2026-09-01',
   '2026-09-30', '2026-09-30', 'Running', '{eng}', '{1}', false, '2026-01-01', '2026-01-01');

insert into contest_registrations (id, contest_id, user_id, language_codes) values
  ('e0000000-0000-4000-8000-0000000000c1', 'f0000000-0000-4000-8000-0000000000c1',
   '11111111-1111-4111-8111-111111111111', '{eng}');

insert into logs (
  id, user_id, language_code, log_activity_id, duration_seconds, computed_score, eligible_official_leaderboard,
  description, created_at, updated_at
) values
  ('d0000000-0000-4000-8000-0000000000c1', '11111111-1111-4111-8111-111111111111', 'eng', 1, 600, 10, false,
   'Running reading', '2026-09-05', '2026-09-05');

insert into contest_logs (contest_id, log_id, duration_seconds, computed_score) values
  ('f0000000-0000-4000-8000-0000000000c1', 'd0000000-0000-4000-8000-0000000000c1', 600, 10);
