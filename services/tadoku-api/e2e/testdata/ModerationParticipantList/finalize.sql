insert into contests (
  id, owner_user_id, owner_user_display_name, private, contest_start, contest_end,
  registration_end, title, language_code_allow_list, activity_type_id_allow_list, official, deleted_at
) values (
  'f0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'Reader One', true,
  '2026-09-01', '2026-09-30', '2026-09-20', 'Deleted', '{jpn}', '{1}', false, '2026-09-10'
), (
  'f0000000-0000-4000-8000-000000000004', '99999999-9999-4999-8999-999999999999', 'Missing', true,
  '2026-09-01', '2026-09-30', '2026-09-20', 'Missing owner', '{jpn}', '{1}', false, null
);

insert into contest_registrations (id, contest_id, user_id, language_codes, deleted_at) values
  ('e0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', '{jpn,eng}', null),
  ('e0000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', '{eng}', null),
  ('e0000000-0000-4000-8000-000000000003', 'f0000000-0000-4000-8000-000000000002', '44444444-4444-4444-8444-444444444444', '{jpn}', null),
  ('e0000000-0000-4000-8000-000000000004', 'f0000000-0000-4000-8000-000000000002', '55555555-5555-4555-8555-555555555555', '{jpn}', '2026-09-09'),
  ('e0000000-0000-4000-8000-000000000005', 'f0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', '{jpn}', null);

insert into logs (id, user_id, language_code, log_activity_id, duration_seconds, computed_score, eligible_official_leaderboard, created_at, updated_at, deleted_at) values
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 60, 0.1, false, '2026-09-01', '2026-09-01', null),
  ('d0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'eng', 1, 60, 0.2, false, '2026-09-02', '2026-09-02', null),
  ('d0000000-0000-4000-8000-000000000003', '44444444-4444-4444-8444-444444444444', 'jpn', 1, 60, 0.3, false, '2026-09-03', '2026-09-03', null),
  ('d0000000-0000-4000-8000-000000000004', '22222222-2222-4222-8222-222222222222', 'eng', 1, 60, 9, false, '2026-09-04', '2026-09-04', '2026-09-05');

insert into contest_logs (contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select 'f0000000-0000-4000-8000-000000000002', id, duration_seconds, computed_score,
  user_id, language_code, log_activity_id, tags, deleted_at, created_at
from logs;

update logs
set description = 'Current profile note',
  duration_seconds = 600,
  computed_score = 4
where id = 'd0000000-0000-4000-8000-000000000002';

update contest_logs
set corrected_at = '2026-09-06'
where log_id = 'd0000000-0000-4000-8000-000000000002';

insert into logs (
  id, user_id, language_code, log_activity_id, duration_seconds, computed_score,
  eligible_official_leaderboard, created_at, updated_at
) values (
  'd0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111',
  'eng', 1, 60, 0.2, false, '2026-09-02', '2026-09-02'
);

-- The same log is also entered in Contest X, which uses platform scoring.
insert into contest_registrations (id, contest_id, user_id, language_codes) values
  ('e0000000-0000-4000-8000-000000000006', 'f0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '{eng}');

insert into contest_logs (contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_created_at)
select 'f0000000-0000-4000-8000-000000000001', id, duration_seconds, computed_score,
  user_id, language_code, log_activity_id, tags, created_at
from logs where id = 'd0000000-0000-4000-8000-000000000002';

insert into scoring_rule_sets (id, scope, contest_id, version, status, mode, created_at, published_at) values
  ('cccccccc-cccc-4ccc-8ccc-000000000001', 'contest', 'f0000000-0000-4000-8000-000000000002', 1, 'published', 'replace', '2026-01-01', '2026-01-02');

insert into scoring_rules (id, rule_set_id, priority, stackable, activity_id, unit_key, language_code, tag, score_source, rate) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'cccccccc-cccc-4ccc-8ccc-000000000001', 10, false, 1, 'pages', 'eng', 'bonus', 'amount', 3),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', 'cccccccc-cccc-4ccc-8ccc-000000000001', 20, false, 1, null, 'eng', null, 'duration_minutes', 2);

update contests set scoring_rule_set_id = 'cccccccc-cccc-4ccc-8ccc-000000000001'
where id = 'f0000000-0000-4000-8000-000000000002';
