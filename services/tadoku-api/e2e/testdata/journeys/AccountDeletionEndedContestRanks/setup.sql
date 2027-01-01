-- Reader One (11111111-…) deletes their account. In the ended contest they rank second overall, second on the eng and
-- activity 1 boards, and are absent from the jpn and activity 2 boards. User Two (44444444-…) and Other Owner
-- (99999999-…) rank around them, so every board shows whether a rank or score moved. Reader One and Other Owner
-- both have a log tagged alpha, so the alpha board shows Reader One leave it while Other Owner stays.
insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Reader One', '2025-01-01 00:00:00Z', '2025-01-01 00:00:00Z'),
  ('99999999-9999-4999-8999-999999999999', 'Other Owner', '2026-01-01', '2026-01-01');

-- Test safety: the cookie value is tadoku_session=UlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlI, a synthetic token.
insert into sessions (token_hash, user_id, authenticated_at, expires_at, created_at) values
  ('4458ef18ed1e6d9b4aca3df642ae4e4a2ccac196ff001e453b60c5cf2859c519',
   '11111111-1111-4111-8111-111111111111', '2026-09-12 11:30:00Z', '2026-10-12 11:30:00Z', '2026-09-12 11:30:00Z');

insert into accounts (user_id, email, email_normalized, password_hash, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'reader@example.test', 'reader@example.test',
   '$2b$04$Kr8WFdLSHO4NBQGmsmwqMe.2VlUTBQIIIXxP6HTw2nPq4IhuQ/P1W', '2025-01-01 00:00:00Z', '2025-01-01 00:00:00Z');

insert into contests (
  id, owner_user_id, owner_user_display_name, private, contest_start, contest_end,
  registration_end, title, language_code_allow_list, activity_type_id_allow_list, official,
  created_at, updated_at
) values
  ('f0000000-0000-4000-8000-0000000000a1', '99999999-9999-4999-8999-999999999999', 'Other Owner', false,
   '2026-08-01', '2026-08-31', '2026-08-31', 'Finished official', '{}', '{1,2}', true,
   '2026-01-01', '2026-01-01');

insert into contest_registrations (id, contest_id, user_id, language_codes) values
  ('e0000000-0000-4000-8000-0000000000b1', 'f0000000-0000-4000-8000-0000000000a1',
   '11111111-1111-4111-8111-111111111111', '{eng}'),
  ('e0000000-0000-4000-8000-0000000000b2', 'f0000000-0000-4000-8000-0000000000a1',
   '44444444-4444-4444-8444-444444444444', '{eng,jpn}'),
  ('e0000000-0000-4000-8000-0000000000b3', 'f0000000-0000-4000-8000-0000000000a1',
   '99999999-9999-4999-8999-999999999999', '{eng,jpn}');

insert into logs (
  id, user_id, language_code, log_activity_id, duration_seconds, computed_score,
  eligible_official_leaderboard, description, created_at, updated_at, tags
) values
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'eng', 1,
   600, 10, true, null, '2026-08-15', '2026-08-15', '{alpha}'),
  ('d0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'eng', 1,
   900, 15, true, null, '2026-08-16', '2026-08-16', '{}'),
  ('d0000000-0000-4000-8000-000000000011', '44444444-4444-4444-8444-444444444444', 'eng', 1,
   2400, 40, true, null, '2026-08-10', '2026-08-10', '{}'),
  ('d0000000-0000-4000-8000-000000000012', '44444444-4444-4444-8444-444444444444', 'jpn', 2,
   480, 8, true, null, '2026-08-11', '2026-08-11', '{}'),
  ('d0000000-0000-4000-8000-000000000021', '99999999-9999-4999-8999-999999999999', 'eng', 2,
   1080, 18, true, null, '2026-08-12', '2026-08-12', '{alpha}'),
  ('d0000000-0000-4000-8000-000000000022', '99999999-9999-4999-8999-999999999999', 'jpn', 1,
   300, 5, true, null, '2026-08-13', '2026-08-13', '{}');

insert into contest_logs (
  contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_created_at
)
select 'f0000000-0000-4000-8000-0000000000a1', id, duration_seconds, computed_score, user_id, language_code,
  log_activity_id, tags, created_at
from logs;

insert into log_tags (log_id, user_id, tag) values
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'alpha'),
  ('d0000000-0000-4000-8000-000000000021', '99999999-9999-4999-8999-999999999999', 'alpha');
