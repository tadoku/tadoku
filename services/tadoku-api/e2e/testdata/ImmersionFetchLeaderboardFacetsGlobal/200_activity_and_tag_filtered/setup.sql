insert into users (id, display_name, created_at, updated_at, deleted_at) values
  ('11111111-1111-4111-8111-111111111111', 'Cedar', '2026-01-01', '2026-01-01', null),
  ('22222222-2222-4222-8222-222222222222', 'Baker', '2026-01-01', '2026-01-01', null),
  ('33333333-3333-4333-8333-333333333333', 'Able', '2026-01-01', '2026-01-01', null),
  ('55555555-5555-4555-8555-555555555555', 'Delta', '2026-01-01', '2026-01-01', null),
  ('66666666-6666-4666-8666-666666666666', 'Zero', '2026-01-01', '2026-01-01', null),
  ('77777777-7777-4777-8777-777777777777', 'Deleted', '2026-01-01', '2026-01-01', '2026-08-01');

insert into contests (id, owner_user_id, owner_user_display_name, "private", contest_start, contest_end, registration_end, title, language_code_allow_list, activity_type_id_allow_list, official, created_at, updated_at) values
  ('f1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'Cedar', false, '2026-01-01', '2026-12-31', '2026-01-31', 'Running fixture', null, '{1,2}', true, '2026-01-01', '2026-01-01'),
  ('f5555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111', 'Cedar', false, '2026-03-01', '2026-03-31', '2026-03-31', 'Ended fixture', null, '{1,2}', false, '2026-01-01', '2026-01-01');

insert into contest_registrations (id, contest_id, user_id, language_codes, created_at, updated_at, deleted_at) values
  ('e1111111-1111-4111-8111-111111111111', 'f1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '{jpn}', '2026-01-01', '2026-01-01', null),
  ('e3333333-3333-4333-8333-333333333333', 'f1111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', '{jpn,eng}', '2026-01-01', '2026-01-01', null),
  ('e2222222-2222-4222-8222-222222222222', 'f1111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '{eng}', '2026-01-01', '2026-01-01', null),
  ('e5555555-5555-4555-8555-555555555555', 'f1111111-1111-4111-8111-111111111111', '55555555-5555-4555-8555-555555555555', '{jpn}', '2026-01-01', '2026-01-01', '2026-02-01'),
  ('e6666666-6666-4666-8666-666666666666', 'f1111111-1111-4111-8111-111111111111', '66666666-6666-4666-8666-666666666666', '{jpn}', '2026-01-01', '2026-01-01', null),
  ('e1111111-1111-4111-8111-555555555555', 'f5555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111', '{jpn}', '2026-03-01', '2026-03-01', null),
  ('e3333333-3333-4333-8333-555555555555', 'f5555555-5555-4555-8555-555555555555', '33333333-3333-4333-8333-333333333333', '{eng}', '2026-03-01', '2026-03-01', null);

insert into logs (id, user_id, language_code, log_activity_id, amount, modifier, computed_score, duration_seconds, eligible_official_leaderboard, created_at, updated_at, deleted_at) values
  ('a1111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 10, 1, null, 60, true, '2026-03-02', '2026-03-02', null),
  ('a1111111-1111-4111-8111-000000000002', '11111111-1111-4111-8111-111111111111', 'jpn', 2, 99, 1, 20, 60, true, '2026-03-03', '2026-03-03', null),
  ('a3333333-3333-4333-8333-000000000003', '33333333-3333-4333-8333-333333333333', 'jpn', 1, 20, 1, null, 60, true, '2026-03-04', '2026-03-04', null),
  ('a3333333-3333-4333-8333-000000000004', '33333333-3333-4333-8333-333333333333', 'eng', 2, 5, 1, null, 60, true, '2026-03-05', '2026-03-05', null),
  ('a2222222-2222-4222-8222-000000000005', '22222222-2222-4222-8222-222222222222', 'eng', 2, 20, 1, null, 60, true, '2026-04-01', '2026-04-01', null),
  ('a5555555-5555-4555-8555-000000000006', '55555555-5555-4555-8555-555555555555', 'jpn', 2, 15, 1, null, 60, true, '2026-01-20', '2026-01-20', null),
  ('a7777777-7777-4777-8777-000000000007', '77777777-7777-4777-8777-777777777777', 'jpn', 2, 50, 1, null, 60, true, '2026-04-02', '2026-04-02', null),
  ('a1111111-1111-4111-8111-000000000008', '11111111-1111-4111-8111-111111111111', 'kor', 2, 1000, 1, null, 60, true, '2026-04-03', '2026-04-03', '2026-04-04'),
  ('a6666666-6666-4666-8666-000000000009', '66666666-6666-4666-8666-666666666666', 'jpn', 1, 0, 1, null, 60, true, '2026-04-05', '2026-04-05', null),
  ('a2222222-2222-4222-8222-000000000010', '22222222-2222-4222-8222-222222222222', 'jpn', 1, 7, 1, null, 60, true, '2025-06-01', '2025-06-01', null),
  ('a2222222-2222-4222-8222-000000000011', '22222222-2222-4222-8222-222222222222', 'zho', 2, 30, 1, null, 60, false, '2026-04-06', '2026-04-06', null);

-- Neither untagged reading log matches the activity or tag filter. Their combined score exceeds real.
insert into logs (user_id, language_code, log_activity_id, duration_seconds, computed_score, eligible_official_leaderboard, created_at, updated_at)
select '22222222-2222-4222-8222-222222222222', 'eng', 1, 60, 2e38, true, '2026-04-07', '2026-04-07'
from generate_series(1, 2);

insert into log_tags (log_id, user_id, tag) values
  ('a1111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-111111111111', 'book'),
  ('a1111111-1111-4111-8111-000000000002', '11111111-1111-4111-8111-111111111111', 'podcast'),
  ('a1111111-1111-4111-8111-000000000002', '11111111-1111-4111-8111-111111111111', 'anime'),
  ('a3333333-3333-4333-8333-000000000003', '33333333-3333-4333-8333-333333333333', 'manga'),
  ('a3333333-3333-4333-8333-000000000004', '33333333-3333-4333-8333-333333333333', 'podcast'),
  ('a5555555-5555-4555-8555-000000000006', '55555555-5555-4555-8555-555555555555', 'podcast'),
  ('a7777777-7777-4777-8777-000000000007', '77777777-7777-4777-8777-777777777777', 'podcast'),
  ('a1111111-1111-4111-8111-000000000008', '11111111-1111-4111-8111-111111111111', 'podcast'),
  ('a6666666-6666-4666-8666-000000000009', '66666666-6666-4666-8666-666666666666', 'book'),
  ('a2222222-2222-4222-8222-000000000010', '22222222-2222-4222-8222-222222222222', 'book');

insert into contest_logs (contest_id, log_id, amount, modifier, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.amount::real, v.modifier::real, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f1111111-1111-4111-8111-111111111111', 'a1111111-1111-4111-8111-000000000001', 10, 1, 60, null),
  ('f1111111-1111-4111-8111-111111111111', 'a1111111-1111-4111-8111-000000000002', 99, 1, 60, 20),
  ('f1111111-1111-4111-8111-111111111111', 'a3333333-3333-4333-8333-000000000003', 20, 1, 60, null),
  ('f1111111-1111-4111-8111-111111111111', 'a3333333-3333-4333-8333-000000000004', 5, 1, 60, null),
  ('f1111111-1111-4111-8111-111111111111', 'a2222222-2222-4222-8222-000000000005', 20, 1, 60, null),
  ('f1111111-1111-4111-8111-111111111111', 'a5555555-5555-4555-8555-000000000006', 15, 1, 60, null),
  ('f1111111-1111-4111-8111-111111111111', 'a1111111-1111-4111-8111-000000000008', 1000, 1, 60, null),
  ('f5555555-5555-4555-8555-555555555555', 'a1111111-1111-4111-8111-000000000002', 99, 1, 60, 20),
  ('f5555555-5555-4555-8555-555555555555', 'a3333333-3333-4333-8333-000000000004', 5, 1, 60, null)
) as v (contest_id, log_id, amount, modifier, duration_seconds, computed_score)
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
