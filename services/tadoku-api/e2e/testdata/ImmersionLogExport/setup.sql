insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Reader', '2026-01-01', '2026-01-01'),
  ('44444444-4444-4444-8444-444444444444', 'Other', '2026-01-01', '2026-01-01'),
  ('22222222-2222-4222-8222-222222222222', 'Admin', '2026-01-01', '2026-01-01');
insert into logs (id, user_id, language_code, log_activity_id, amount, unit_key, modifier, duration_seconds, computed_score, description, eligible_official_leaderboard, created_at, updated_at, deleted_at) values
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 10.5, 'pages', 2, null, null, E'Comma, "quote"\n日本語', false, '2026-09-01T01:02:03.123456Z', '2026-09-01T01:02:03.123456Z', null),
  ('d0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'eng', 2, null, null, null, 60, 0, null, false, '2026-09-01T01:02:03.123456Z', '2026-09-01T01:02:03.123456Z', null),
  ('d0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 2.5, 'pages', 2, 90, 7.25, '=SUM(A1)', false, '2026-09-02T00:00:00Z', '2026-09-02T00:00:00Z', null),
  ('d0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'eng', 2, null, null, null, 1, 0.5, '+text', false, '2026-09-03T00:00:00Z', '2026-09-03T00:00:00Z', null),
  ('d0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'eng', 2, null, null, null, 30, 2, '-text', false, '2026-09-04T00:00:00Z', '2026-09-04T00:00:00Z', null),
  ('d0000000-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111', 'eng', 2, null, null, null, 30, 2, '@text', false, '2026-09-05T00:00:00Z', '2026-09-05T00:00:00Z', null),
  ('d0000000-0000-4000-8000-000000000007', '11111111-1111-4111-8111-111111111111', 'eng', 2, null, null, null, 30, 2, E'\ttext', false, '2026-09-06T00:00:00Z', '2026-09-06T00:00:00Z', null),
  ('d0000000-0000-4000-8000-000000000008', '11111111-1111-4111-8111-111111111111', 'eng', 2, null, null, null, 30, 2, E'\rtext', false, '2026-09-07T00:00:00Z', '2026-09-07T00:00:00Z', null),
  ('a0000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'eng', 2, null, null, null, 60, 3, 'Admin log', false, '2026-09-01T00:00:00Z', '2026-09-01T00:00:00Z', null),
  ('b0000000-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'eng', 2, null, null, null, 60, 3, 'Other log', false, '2026-09-01T00:00:00Z', '2026-09-01T00:00:00Z', null),
  ('d0000000-0000-4000-8000-000000000009', '11111111-1111-4111-8111-111111111111', 'eng', 2, null, null, null, 1, 0.5, '+text', false, '2026-09-03T00:00:00Z', '2026-09-03T00:00:00Z', '2026-09-08');
insert into log_tags (log_id, user_id, tag) values
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'zeta'),
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'comma, tag'),
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'alpha'),
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '=formula'),
  ('d0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', '@tag');
insert into contests (id, owner_user_id, owner_user_display_name, private, contest_start, contest_end, registration_end, title, activity_type_id_allow_list, official) values
  ('f0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Reader', false, '2026-09-01', '2026-09-30', '2026-09-30', 'Export fixture', '{1}', false);
insert into contest_logs (contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 120, 999)
) as v (contest_id, log_id, duration_seconds, computed_score)
inner join logs on logs.id = v.log_id::uuid;

-- Like the application, logs.tags carries each log's tags, sorted.
update logs
set tags = log_tag_sets.tags
from (
  select log_tags.tenant, log_tags.log_id, array_agg(log_tags.tag::text order by log_tags.tag collate "C") as tags
  from log_tags
  group by log_tags.tenant, log_tags.log_id
) as log_tag_sets
where logs.tenant = log_tag_sets.tenant
  and logs.id = log_tag_sets.log_id
  and logs.tags is distinct from log_tag_sets.tags;

-- Like the application, the contest_logs copies match their log.
update contest_logs
set
  user_id = logs.user_id,
  language_code = logs.language_code,
  log_activity_id = logs.log_activity_id,
  tags = logs.tags,
  log_deleted_at = logs.deleted_at,
  log_created_at = logs.created_at
from logs
where logs.tenant = contest_logs.tenant
  and logs.id = contest_logs.log_id
  and (
    contest_logs.user_id, contest_logs.language_code, contest_logs.log_activity_id, contest_logs.tags,
    contest_logs.log_deleted_at, contest_logs.log_created_at
  ) is distinct from (
    logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
  );
