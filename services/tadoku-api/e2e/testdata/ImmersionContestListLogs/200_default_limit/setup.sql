insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Stored Reader', '2026-01-01', '2026-09-13'),
  ('44444444-4444-4444-8444-444444444444', 'Reader Two', '2026-01-01', '2026-01-01'),
  ('99999999-9999-4999-8999-999999999999', 'Owner', '2026-01-01', '2026-01-01');
insert into contests (id, owner_user_id, owner_user_display_name, "private", contest_start, contest_end, registration_end, title, language_code_allow_list, activity_type_id_allow_list, official, created_at, updated_at) values
  ('f1111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999999', 'stale', false, '2025-12-01', '2026-09-30', '2026-08-31', 'Detach fixture', '{jpn,eng}', '{1}', true, '2026-01-01', '2026-01-01');
insert into contest_registrations (id, contest_id, user_id, language_codes, created_at, updated_at) values
  ('e1111111-1111-4111-8111-111111111111', 'f1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '{jpn,eng}', '2026-01-01', '2026-01-01');
insert into logs (id, user_id, language_code, log_activity_id, duration_seconds, computed_score, eligible_official_leaderboard, created_at, updated_at) values
  ('d1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'jpn', 1, 60, 1, true, '2026-09-01', '2026-09-01'),
  ('d2222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'eng', 1, 60, 1, true, '2026-09-01', '2026-09-01'),
  ('d3333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444', 'eng', 1, 60, 1, true, '2026-09-01', '2026-09-01');
insert into contest_logs (contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f1111111-1111-4111-8111-111111111111', 'd1111111-1111-4111-8111-111111111111', 60, 1),
  ('f1111111-1111-4111-8111-111111111111', 'd2222222-2222-4222-8222-222222222222', 60, 1),
  ('f1111111-1111-4111-8111-111111111111', 'd3333333-3333-4333-8333-333333333333', 60, 1)
) as v (contest_id, log_id, duration_seconds, computed_score)
inner join logs on logs.id = v.log_id::uuid;
update logs set created_at='2026-09-01 01:00:00', updated_at='2026-09-02', amount=10, modifier=2, computed_score=0, unit_key='pages', description='A detailed log' where id='d1111111-1111-4111-8111-111111111111';
update logs set created_at='2026-09-03', computed_score=null where id='d2222222-2222-4222-8222-222222222222';
update logs set created_at='2026-09-04' where id='d3333333-3333-4333-8333-333333333333';
update contest_logs set unit_key='pages', amount=3, modifier=4, duration_seconds=120, computed_score=null where log_id='d1111111-1111-4111-8111-111111111111';
update contest_logs set computed_score=0 where log_id='d2222222-2222-4222-8222-222222222222';
insert into logs (id,user_id,language_code,log_activity_id,amount,modifier,duration_seconds,eligible_official_leaderboard,created_at,updated_at,deleted_at) values
 ('d4444444-4444-4444-8444-444444444444','11111111-1111-4111-8111-111111111111','eng',2,5,2,90,false,'2026-09-05','2026-09-05','2026-09-06'),
 ('d5555555-5555-4555-8555-555555555555','11111111-1111-4111-8111-111111111111','jpn',3,7,0.5,30,false,'2026-09-02','2026-09-02',null);
insert into contest_logs (contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f1111111-1111-4111-8111-111111111111','d4444444-4444-4444-8444-444444444444',90,50),
  ('f1111111-1111-4111-8111-111111111111','d5555555-5555-4555-8555-555555555555',30,8)
) as v (contest_id, log_id, duration_seconds, computed_score)
inner join logs on logs.id = v.log_id::uuid;
insert into log_tags (log_id,user_id,tag) values
 ('d1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','zeta'), ('d1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','alpha'), ('d1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','comma, tag');
insert into contests (id,owner_user_id,owner_user_display_name,private,contest_start,contest_end,registration_end,title,language_code_allow_list,activity_type_id_allow_list,official,created_at,updated_at) values
 ('f2222222-2222-4222-8222-222222222222','99999999-9999-4999-8999-999999999999','stale',true,'2026-09-01','2026-09-30','2026-09-30','Private reading','{jpn}','{1}',false,'2026-01-01','2026-01-01');
insert into contest_registrations (id,contest_id,user_id,language_codes) values
 ('e2222222-2222-4222-8222-222222222222','f2222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','{jpn}');
insert into contest_logs (contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f2222222-2222-4222-8222-222222222222','d1111111-1111-4111-8111-111111111111',60,0)
) as v (contest_id, log_id, duration_seconds, computed_score)
inner join logs on logs.id = v.log_id::uuid;
delete from log_tags; delete from contest_logs; delete from logs;
insert into logs (id,user_id,language_code,log_activity_id,duration_seconds,eligible_official_leaderboard,created_at,updated_at)
select ('aaaaaaaa-aaaa-4aaa-8aaa-' || lpad(n::text,12,'0'))::uuid, '11111111-1111-4111-8111-111111111111', 'jpn', 1, n, false, '2026-01-01'::timestamp+n*interval '1 minute', '2026-01-01' from generate_series(1,105) n;
insert into contest_logs (contest_id,log_id,duration_seconds,computed_score,user_id,language_code,log_activity_id,tags,log_deleted_at,log_created_at) select 'f1111111-1111-4111-8111-111111111111', id, duration_seconds, duration_seconds::real, user_id, language_code, log_activity_id, tags, deleted_at, created_at from logs;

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
