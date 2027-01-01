insert into contests (
  id, owner_user_id, owner_user_display_name, "private", contest_start, contest_end,
  registration_end, title, activity_type_id_allow_list, official, created_at, updated_at, deleted_at
) values
  ('a1111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999999', 'Owner', false,
    '2026-09-01', '2026-09-30', '2026-08-31', 'Populated', '{1}', false, '2026-01-01', '2026-01-01', null),
  ('a2222222-2222-4222-8222-222222222222', '99999999-9999-4999-8999-999999999999', 'Owner', false,
    '2026-09-01', '2026-09-30', '2026-08-31', 'Empty', '{1}', false, '2026-01-01', '2026-01-01', null),
  ('a3333333-3333-4333-8333-333333333333', '99999999-9999-4999-8999-999999999999', 'Owner', true,
    '2026-09-01', '2026-09-30', '2026-08-31', 'Private', '{1}', false, '2026-01-01', '2026-01-01', null),
  ('a4444444-4444-4444-8444-444444444444', '99999999-9999-4999-8999-999999999999', 'Owner', false,
    '2026-09-01', '2026-09-30', '2026-08-31', 'Deleted', '{1}', false, '2026-01-01', '2026-01-01', '2026-09-01'),
  ('a5555555-5555-4555-8555-555555555555', '99999999-9999-4999-8999-999999999999', 'Owner', false,
    '2026-09-01', '2026-09-30', '2026-08-31', 'Other contest', '{1}', false, '2026-01-01', '2026-01-01', null);

insert into contest_registrations (id, contest_id, user_id, language_codes) values
  ('c1111111-1111-4111-8111-111111111111', 'a2222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333', '{jpn,eng}');

insert into logs (
  id, user_id, language_code, log_activity_id, duration_seconds, computed_score,
  eligible_official_leaderboard, created_at, updated_at, deleted_at
) values
  ('d1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 60, 1, true, '2026-09-01', '2026-09-01', null),
  ('d2222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 60, 1, true, '2026-09-01', '2026-09-01', null),
  ('d3333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222', 'eng', 1, 60, 1, true, '2026-09-01', '2026-09-01', null),
  ('d4444444-4444-4444-8444-444444444444', '33333333-3333-4333-8333-333333333333', 'fra', 1, 60, 1, true, '2026-09-01', '2026-09-01', '2026-09-02');

insert into contest_logs (contest_id, log_id, amount, modifier, unit_key, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.amount::real, v.modifier::real, v.unit_key::text, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('a1111111-1111-4111-8111-111111111111', 'd1111111-1111-4111-8111-111111111111', 9, 9, 'pages', null, 0),
  ('a1111111-1111-4111-8111-111111111111', 'd2222222-2222-4222-8222-222222222222', 2.5, 2, 'pages', null, null),
  ('a1111111-1111-4111-8111-111111111111', 'd3333333-3333-4333-8333-333333333333', 7, 2, 'pages', null, 0.1),
  ('a1111111-1111-4111-8111-111111111111', 'd4444444-4444-4444-8444-444444444444', null, null, null, 60, 100),
  ('a3333333-3333-4333-8333-333333333333', 'd1111111-1111-4111-8111-111111111111', null, null, null, 60, 2),
  ('a4444444-4444-4444-8444-444444444444', 'd2222222-2222-4222-8222-222222222222', null, null, null, 60, 5),
  ('a5555555-5555-4555-8555-555555555555', 'd3333333-3333-4333-8333-333333333333', null, null, null, 60, 500)
) as v (contest_id, log_id, amount, modifier, unit_key, duration_seconds, computed_score)
inner join logs on logs.id = v.log_id::uuid;
