-- Reader One (11111111-…) and User Two (44444444-…) each log 10 minutes tagged manga in a running official contest
-- that ends on 2026-09-30. Reader One retags the log while the contest runs, then retags it and changes its duration
-- after the end. Every contest_logs row carries the copies the application writes.
insert into contests (
  id, owner_user_id, owner_user_display_name, private, contest_start, contest_end,
  registration_end, title, language_code_allow_list, activity_type_id_allow_list, official,
  created_at, updated_at
) values
  ('f0000000-0000-4000-8000-0000000000c1', '22222222-2222-4222-8222-222222222222', 'Admin One', false,
   '2026-09-01', '2026-09-30', '2026-09-30', 'September official', '{}', '{1,2}', true,
   '2026-01-01', '2026-01-01');

insert into contest_registrations (id, contest_id, user_id, language_codes) values
  ('e0000000-0000-4000-8000-0000000000c1', 'f0000000-0000-4000-8000-0000000000c1',
   '11111111-1111-4111-8111-111111111111', '{eng}'),
  ('e0000000-0000-4000-8000-0000000000c2', 'f0000000-0000-4000-8000-0000000000c1',
   '44444444-4444-4444-8444-444444444444', '{eng}');

insert into logs (
  id, user_id, language_code, log_activity_id, duration_seconds, computed_score,
  eligible_official_leaderboard, description, created_at, updated_at, tags
) values
  ('d0000000-0000-4000-8000-0000000000c1', '11111111-1111-4111-8111-111111111111', 'eng', 2,
   600, 4, true, null, '2026-09-05', '2026-09-05', '{manga}'),
  ('d0000000-0000-4000-8000-0000000000c2', '44444444-4444-4444-8444-444444444444', 'eng', 2,
   600, 4, true, null, '2026-09-06', '2026-09-06', '{manga}');

insert into contest_logs (
  contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_created_at
)
select 'f0000000-0000-4000-8000-0000000000c1', id, duration_seconds, computed_score, user_id, language_code,
  log_activity_id, tags, created_at
from logs;

insert into log_tags (log_id, user_id, tag)
select id, user_id, 'manga' from logs;
