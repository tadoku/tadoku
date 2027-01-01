-- The contest ended on 2026-03-31. contest_logs.tags holds each log's tags as they were at the end; logs.tags and
-- log_tags hold them as edited since. Filtered boards and contest views read the frozen tags: under podcast, Cedar
-- scores 20 and Able 7, where the live tags would give Able 12 and Baker 3.
insert into users (id, display_name, created_at, updated_at, deleted_at) values
  ('11111111-1111-4111-8111-111111111111', 'Cedar', '2026-01-01', '2026-01-01', null),
  ('22222222-2222-4222-8222-222222222222', 'Baker', '2026-01-01', '2026-01-01', null),
  ('33333333-3333-4333-8333-333333333333', 'Able', '2026-01-01', '2026-01-01', null);

insert into contests (id, owner_user_id, owner_user_display_name, "private", contest_start, contest_end, registration_end, title, language_code_allow_list, activity_type_id_allow_list, official, created_at, updated_at) values
  ('f5555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111', 'Cedar', false, '2026-03-01', '2026-03-31', '2026-03-31', 'Ended fixture', null, '{1,2}', false, '2026-01-01', '2026-01-01');

insert into contest_registrations (id, contest_id, user_id, language_codes, created_at, updated_at, deleted_at) values
  ('e1111111-1111-4111-8111-555555555555', 'f5555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111', '{jpn}', '2026-03-01', '2026-03-01', null),
  ('e3333333-3333-4333-8333-555555555555', 'f5555555-5555-4555-8555-555555555555', '33333333-3333-4333-8333-333333333333', '{eng,jpn}', '2026-03-01', '2026-03-01', null),
  ('e2222222-2222-4222-8222-555555555555', 'f5555555-5555-4555-8555-555555555555', '22222222-2222-4222-8222-222222222222', '{eng}', '2026-03-01', '2026-03-01', null);

insert into logs (id, user_id, language_code, log_activity_id, amount, modifier, computed_score, duration_seconds, eligible_official_leaderboard, created_at, updated_at, deleted_at, tags) values
  ('a1111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-111111111111', 'jpn', 2, 20, 1, 20, 60, false, '2026-03-02', '2026-04-02', null, '{anime}'),
  ('a1111111-1111-4111-8111-000000000002', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 10, 1, 10, 60, false, '2026-03-03', '2026-03-03', null, '{book}'),
  ('a3333333-3333-4333-8333-000000000003', '33333333-3333-4333-8333-333333333333', 'eng', 2, 5, 1, 5, 60, false, '2026-03-04', '2026-04-04', null, '{podcast}'),
  ('a3333333-3333-4333-8333-000000000004', '33333333-3333-4333-8333-333333333333', 'jpn', 1, 7, 1, 7, 60, false, '2026-03-05', '2026-03-05', null, '{manga,podcast}'),
  ('a2222222-2222-4222-8222-000000000005', '22222222-2222-4222-8222-222222222222', 'eng', 2, 3, 1, 3, 60, false, '2026-03-06', '2026-04-06', null, '{podcast}'),
  ('a2222222-2222-4222-8222-000000000006', '22222222-2222-4222-8222-222222222222', 'eng', 1, 50, 1, 50, 60, false, '2026-03-07', '2026-03-07', '2026-03-08', '{podcast}');

insert into log_tags (log_id, user_id, tag)
select logs.id, logs.user_id, tags.tag
from logs
cross join unnest(logs.tags) as tags (tag);

insert into contest_logs (contest_id, log_id, amount, modifier, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select 'f5555555-5555-4555-8555-555555555555', logs.id, logs.amount, logs.modifier, logs.duration_seconds, logs.computed_score,
  logs.user_id, logs.language_code, logs.log_activity_id, frozen.tags, logs.deleted_at, logs.created_at
from logs
inner join (values
  ('a1111111-1111-4111-8111-000000000001'::uuid, '{podcast}'::text[]),
  ('a1111111-1111-4111-8111-000000000002'::uuid, '{book}'::text[]),
  ('a3333333-3333-4333-8333-000000000003'::uuid, '{anime}'::text[]),
  ('a3333333-3333-4333-8333-000000000004'::uuid, '{manga,podcast}'::text[]),
  ('a2222222-2222-4222-8222-000000000005'::uuid, '{}'::text[]),
  ('a2222222-2222-4222-8222-000000000006'::uuid, '{podcast}'::text[])
) as frozen (log_id, tags) on frozen.log_id = logs.id;
