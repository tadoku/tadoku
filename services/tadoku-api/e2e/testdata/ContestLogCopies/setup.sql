-- One running contest (f0…d1, until 2026-09-30) and one that ended on 2026-09-10 (f0…d2), on the fixture day
-- 2026-09-12. Reader One (11111111-…) has a log in both contests, a jpn log in the running one and an unattached log;
-- User Two (44444444-…) has a log in both. Every contest_logs row carries its log's copies, so each write starts from
-- no drift.
insert into contests (
  id, owner_user_id, owner_user_display_name, private, contest_start, contest_end,
  registration_end, title, language_code_allow_list, activity_type_id_allow_list, official,
  created_at, updated_at
) values
  ('f0000000-0000-4000-8000-0000000000d1', '22222222-2222-4222-8222-222222222222', 'Admin One', false,
   '2026-09-01', '2026-09-30', '2026-09-30', 'Running', '{}', '{1,2}', true, '2026-01-01', '2026-01-01'),
  ('f0000000-0000-4000-8000-0000000000d2', '22222222-2222-4222-8222-222222222222', 'Admin One', false,
   '2026-08-01', '2026-09-10', '2026-09-10', 'Ended', '{}', '{1,2}', false, '2026-01-01', '2026-01-01');

insert into contest_registrations (id, contest_id, user_id, language_codes) values
  ('e0000000-0000-4000-8000-0000000000d1', 'f0000000-0000-4000-8000-0000000000d1',
   '11111111-1111-4111-8111-111111111111', '{eng,jpn}'),
  ('e0000000-0000-4000-8000-0000000000d2', 'f0000000-0000-4000-8000-0000000000d2',
   '11111111-1111-4111-8111-111111111111', '{eng}'),
  ('e0000000-0000-4000-8000-0000000000d3', 'f0000000-0000-4000-8000-0000000000d1',
   '44444444-4444-4444-8444-444444444444', '{eng}'),
  ('e0000000-0000-4000-8000-0000000000d4', 'f0000000-0000-4000-8000-0000000000d2',
   '44444444-4444-4444-8444-444444444444', '{eng}');

insert into logs (
  id, user_id, language_code, log_activity_id, duration_seconds, computed_score,
  eligible_official_leaderboard, description, created_at, updated_at, tags
) values
  ('d0000000-0000-4000-8000-0000000000d1', '11111111-1111-4111-8111-111111111111', 'eng', 2,
   600, 4, true, 'both contests', '2026-09-05', '2026-09-05', '{manga}'),
  ('d0000000-0000-4000-8000-0000000000d2', '11111111-1111-4111-8111-111111111111', 'jpn', 2,
   600, 4, true, 'running only', '2026-09-06', '2026-09-06', '{anime,book}'),
  ('d0000000-0000-4000-8000-0000000000d3', '44444444-4444-4444-8444-444444444444', 'eng', 2,
   600, 4, true, 'both contests', '2026-09-07', '2026-09-07', '{podcast}'),
  ('d0000000-0000-4000-8000-0000000000d4', '11111111-1111-4111-8111-111111111111', 'eng', 2,
   600, 4, false, 'unattached', '2026-09-11', '2026-09-11', '{}');

insert into log_tags (log_id, user_id, tag)
select logs.id, logs.user_id, tags.tag
from logs
cross join unnest(logs.tags) as tags (tag);

insert into contest_logs (
  contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_created_at
)
select attached.contest_id, logs.id, logs.duration_seconds, logs.computed_score, logs.user_id, logs.language_code,
  logs.log_activity_id, logs.tags, logs.created_at
from logs
inner join (values
  ('f0000000-0000-4000-8000-0000000000d1'::uuid, 'd0000000-0000-4000-8000-0000000000d1'::uuid),
  ('f0000000-0000-4000-8000-0000000000d2'::uuid, 'd0000000-0000-4000-8000-0000000000d1'::uuid),
  ('f0000000-0000-4000-8000-0000000000d1'::uuid, 'd0000000-0000-4000-8000-0000000000d2'::uuid),
  ('f0000000-0000-4000-8000-0000000000d1'::uuid, 'd0000000-0000-4000-8000-0000000000d3'::uuid),
  ('f0000000-0000-4000-8000-0000000000d2'::uuid, 'd0000000-0000-4000-8000-0000000000d3'::uuid)
) as attached (contest_id, log_id) on attached.log_id = logs.id;

-- The running-only log has a corrected tracking value and an explicitly cleared description.
update contest_logs
set corrected_at = '2026-09-07',
  duration_seconds = 300,
  computed_score = 2
where log_id = 'd0000000-0000-4000-8000-0000000000d2';
