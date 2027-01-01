insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Stored Reader', '2026-01-01', '2026-09-13'),
  ('44444444-4444-4444-8444-444444444444', 'Reader Two', '2026-01-01', '2026-01-01'),
  ('99999999-9999-4999-8999-999999999999', 'Owner', '2026-01-01', '2026-01-01');
insert into contests (id, owner_user_id, owner_user_display_name, "private", contest_start, contest_end, registration_end, title, language_code_allow_list, activity_type_id_allow_list, official, created_at, updated_at) values
  ('f1111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999999', 'stale', false, '2025-12-01', '2026-09-30', '2026-08-31', 'Detach fixture', '{jpn,eng}', '{1}', true, '2026-01-01', '2026-01-01');
insert into contest_registrations (id, contest_id, user_id, language_codes, created_at, updated_at) values
  ('e1111111-1111-4111-8111-111111111111', 'f1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '{jpn,eng}', '2026-01-01', '2026-01-01');
insert into logs (id,user_id,language_code,log_activity_id,amount,modifier,computed_score,duration_seconds,eligible_official_leaderboard,created_at,updated_at,deleted_at) values
('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 10, 2, null, 60, false, '2026-01-01 00:00:00', '2026-01-01 00:00:00', null),
('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', '11111111-1111-4111-8111-111111111111', 'eng', 2, 100, 1, 0, 60, false, '2026-01-01 23:59:59', '2026-01-01 23:59:59', null),
('aaaaaaaa-aaaa-4aaa-8aaa-000000000003', '11111111-1111-4111-8111-111111111111', 'eng', 2, 99, 1, 7.5, 60, false, '2026-12-31 23:59:59', '2026-12-31 23:59:59', null),
('aaaaaaaa-aaaa-4aaa-8aaa-000000000004', '11111111-1111-4111-8111-111111111111', 'jpn', 3, 3, 1, null, 60, false, '2026-06-01', '2026-06-01', null),
('aaaaaaaa-aaaa-4aaa-8aaa-000000000005', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 100, 1, null, 60, false, '2025-12-31 23:59:59', '2025-12-31 23:59:59', null),
('aaaaaaaa-aaaa-4aaa-8aaa-000000000006', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 200, 1, null, 60, false, '2027-01-01', '2027-01-01', null),
('aaaaaaaa-aaaa-4aaa-8aaa-000000000007', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 999, 1, null, 60, false, '2026-05-01', '2026-05-01', '2026-05-02'),
('aaaaaaaa-aaaa-4aaa-8aaa-000000000008', '11111111-1111-4111-8111-111111111111', 'fra', 4, 4, 1, null, 60, false, '2026-02-01', '2026-02-01', null),
('aaaaaaaa-aaaa-4aaa-8aaa-000000000009', '11111111-1111-4111-8111-111111111111', 'deu', 5, 2, 1, null, 60, false, '2026-02-02', '2026-02-02', null);
insert into logs (id,user_id,language_code,log_activity_id,amount,modifier,duration_seconds,eligible_official_leaderboard,created_at,updated_at) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','44444444-4444-4444-8444-444444444444','jpn',1,555,1,60,false,'2026-01-01','2026-01-01');
insert into contest_logs (contest_id, log_id, amount, modifier, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.amount::real, v.modifier::real, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f1111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 1, 2, 60, null),
  ('f1111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', 2, 2, 60, 0),
  ('f1111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003', 3, 2, 60, 11.5),
  ('f1111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004', 4, 2, 60, 3),
  ('f1111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000005', 5, 2, 60, null),
  ('f1111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000006', 5, 2, 60, null),
  ('f1111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000007', 7, 2, 60, 999)
) as v (contest_id, log_id, amount, modifier, duration_seconds, computed_score)
inner join logs on logs.id = v.log_id::uuid;
insert into contest_logs (contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f1111111-1111-4111-8111-111111111111','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',60,1000)
) as v (contest_id, log_id, duration_seconds, computed_score)
inner join logs on logs.id = v.log_id::uuid;
insert into log_tags (log_id, user_id, tag) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-111111111111', 'alpha'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-111111111111', 'comma, tag'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000003', '11111111-1111-4111-8111-111111111111', 'alpha'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000003', '11111111-1111-4111-8111-111111111111', 'beta'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000004', '11111111-1111-4111-8111-111111111111', 'beta'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000007', '11111111-1111-4111-8111-111111111111', 'alpha'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '44444444-4444-4444-8444-444444444444', 'alpha');
delete from users where id='99999999-9999-4999-8999-999999999999';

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
