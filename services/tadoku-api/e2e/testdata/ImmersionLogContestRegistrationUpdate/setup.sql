delete from platform_scoring_config;
delete from scoring_rules;
delete from scoring_rule_sets;
insert into scoring_rule_sets (id, scope, version, status, created_at, published_at) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001','platform',1,'published','2026-01-01','2026-01-02'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002','platform',2,'draft','2026-02-01',null),
 ('aaaaaaaa-aaaa-4aaa-8aaa-000000000003','platform',3,'published','2026-02-02','2026-02-03');
insert into scoring_rules (id,rule_set_id,priority,stackable,activity_id,unit_key,language_code,tag,score_source,rate) values
 ('bbbbbbbb-bbbb-4bbb-8bbb-000000000002','aaaaaaaa-aaaa-4aaa-8aaa-000000000001',20,false,1,'pages',null,null,'amount',2),
 ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-000000000001',10,true,1,'pages',null,'manga','amount',0.5),
 ('bbbbbbbb-bbbb-4bbb-8bbb-000000000003','aaaaaaaa-aaaa-4aaa-8aaa-000000000001',30,false,5,null,null,null,'duration_minutes',0.5),
 ('bbbbbbbb-bbbb-4bbb-8bbb-000000000004','aaaaaaaa-aaaa-4aaa-8aaa-000000000002',5,false,2,null,null,null,'amount',3),
 ('bbbbbbbb-bbbb-4bbb-8bbb-000000000005','aaaaaaaa-aaaa-4aaa-8aaa-000000000003',5,false,5,null,null,null,'duration_minutes',0.8);
insert into platform_scoring_config (singleton,active_rule_set_id) values (true,'aaaaaaaa-aaaa-4aaa-8aaa-000000000001');
insert into users (id,display_name,created_at,updated_at) values
 ('11111111-1111-4111-8111-111111111111','Reader One','2026-01-01','2026-01-01'),
 ('22222222-2222-4222-8222-222222222222','Other Owner','2026-01-01','2026-01-01');
insert into contests (id,owner_user_id,owner_user_display_name,"private",contest_start,contest_end,registration_end,title,language_code_allow_list,activity_type_id_allow_list,official,created_at,updated_at) values
 ('f0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','Reader One',false,'2026-09-01','2026-09-30','2026-09-20','Owned','{eng}','{1,5}',false,'2026-01-01','2026-01-01'),
 ('f0000000-0000-4000-8000-000000000002','22222222-2222-4222-8222-222222222222','Other Owner',false,'2026-09-01','2026-09-30','2026-09-20','Other','{eng}','{1}',false,'2026-01-01','2026-01-01'),
 ('f0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','Reader One',false,'2026-09-01','2026-09-30','2026-09-20','Replace','{eng}','{5}',false,'2026-01-01','2026-01-01'),
 ('f0000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111','Reader One',false,'2026-09-01','2026-09-30','2026-09-20','Inherit','{eng}','{1}',false,'2026-01-01','2026-01-01'),
 ('f0000000-0000-4000-8000-000000000005','11111111-1111-4111-8111-111111111111','Reader One',false,'2026-08-01','2026-09-10','2026-08-01','Ended','{eng}','{1}',false,'2026-01-01','2026-01-01');
insert into scoring_rule_sets (id,scope,contest_id,version,status,mode,fallback_rule_set_id,created_at,published_at) values
 ('cccccccc-cccc-4ccc-8ccc-000000000001','contest','f0000000-0000-4000-8000-000000000001',1,'published','override','aaaaaaaa-aaaa-4aaa-8aaa-000000000003','2026-03-01','2026-03-02'),
 ('cccccccc-cccc-4ccc-8ccc-000000000002','contest','f0000000-0000-4000-8000-000000000001',2,'draft','replace',null,'2026-04-01',null),
 ('cccccccc-cccc-4ccc-8ccc-000000000003','contest','f0000000-0000-4000-8000-000000000002',1,'published','replace',null,'2026-05-01','2026-05-02'),
 ('cccccccc-cccc-4ccc-8ccc-000000000004','contest','f0000000-0000-4000-8000-000000000003',1,'published','replace',null,'2026-06-01','2026-06-02');
insert into scoring_rules (id,rule_set_id,priority,stackable,activity_id,score_source,rate) values
 ('dddddddd-dddd-4ddd-8ddd-000000000001','cccccccc-cccc-4ccc-8ccc-000000000001',20,false,1,'amount',4),
 ('dddddddd-dddd-4ddd-8ddd-000000000002','cccccccc-cccc-4ccc-8ccc-000000000002',10,false,1,'amount',5),
 ('dddddddd-dddd-4ddd-8ddd-000000000003','cccccccc-cccc-4ccc-8ccc-000000000003',10,false,1,'amount',6);
update contests set scoring_rule_set_id='cccccccc-cccc-4ccc-8ccc-000000000001' where id='f0000000-0000-4000-8000-000000000001';
update contests set scoring_rule_set_id='cccccccc-cccc-4ccc-8ccc-000000000003' where id='f0000000-0000-4000-8000-000000000002';
update contests set scoring_rule_set_id='cccccccc-cccc-4ccc-8ccc-000000000004' where id='f0000000-0000-4000-8000-000000000003';
insert into contest_registrations (id,contest_id,user_id,language_codes) values
 ('eeeeeeee-eeee-4eee-8eee-000000000001','f0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','{eng}'),
 ('eeeeeeee-eeee-4eee-8eee-000000000002','f0000000-0000-4000-8000-000000000002','22222222-2222-4222-8222-222222222222','{eng}'),
 ('eeeeeeee-eeee-4eee-8eee-000000000003','f0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','{eng}'),
 ('eeeeeeee-eeee-4eee-8eee-000000000004','f0000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111','{eng}'),
 ('eeeeeeee-eeee-4eee-8eee-000000000005','f0000000-0000-4000-8000-000000000005','11111111-1111-4111-8111-111111111111','{eng}');

insert into logs (id,user_id,language_code,log_activity_id,unit_key,amount,modifier,duration_seconds,computed_score,eligible_official_leaderboard,description,created_at,updated_at) values
 ('d1000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','eng',1,'pages',4,1,120,4,true,'before','2026-09-01','2026-09-01'),
 ('d1000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','eng',1,'pages',4,1,120,4,false,'frozen','2026-01-01','2026-01-01'),
 ('d1000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','eng',1,'pages',4,1,120,4,false,'locked owner','2026-01-01','2026-01-01');
update logs set frozen_at='2026-09-01' where id='d1000000-0000-4000-8000-000000000002';
insert into contest_logs (contest_id, log_id, unit_key, amount, modifier, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.unit_key::text, v.amount::real, v.modifier::real, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f0000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001','pages',4,1,120,4),
  ('f0000000-0000-4000-8000-000000000005','d1000000-0000-4000-8000-000000000001','pages',4,1,120,4)
) as v (contest_id, log_id, unit_key, amount, modifier, duration_seconds, computed_score)
inner join logs on logs.id = v.log_id::uuid;
insert into log_tags(log_id,user_id,tag) values ('d1000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','old');

insert into users (id,display_name,created_at,updated_at) values ('44444444-4444-4444-8444-444444444444','User Two','2026-01-01','2026-01-01');
insert into logs (id,user_id,language_code,log_activity_id,unit_key,amount,modifier,duration_seconds,computed_score,score_rule_set_id,score_rule_ids,score_rates,score_source,eligible_official_leaderboard,description,created_at,updated_at) values
 ('d2000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','eng',1,'retired_reading_unit',10,1.7,null,17,'aaaaaaaa-aaaa-4aaa-8aaa-000000000001','{bbbbbbbb-bbbb-4bbb-8bbb-000000000002}','{1.7}','amount',false,'historical unit','2026-09-01','2026-09-01'),
 ('d3000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','eng',1,null,null,null,60,1,null,null,null,null,false,'missing tracking no-op','2026-09-01','2026-09-01'),
 ('d4000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111','eng',1,null,null,null,60,1,null,null,null,null,false,'missing tracking detach','2026-09-01','2026-09-01'),
 ('d5000000-0000-4000-8000-000000000005','11111111-1111-4111-8111-111111111111','eng',5,null,null,null,600,17,'aaaaaaaa-aaaa-4aaa-8aaa-000000000001','{bbbbbbbb-bbbb-4bbb-8bbb-000000000003}','{1.7}','duration_minutes',false,'duration baseline','2026-09-01','2026-09-01');
insert into contest_logs (contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f0000000-0000-4000-8000-000000000004','d3000000-0000-4000-8000-000000000003',60,17),
  ('f0000000-0000-4000-8000-000000000004','d4000000-0000-4000-8000-000000000004',60,17)
) as v (contest_id, log_id, duration_seconds, computed_score)
inner join logs on logs.id = v.log_id::uuid;
insert into contests (id,owner_user_id,owner_user_display_name,"private",contest_start,contest_end,registration_end,title,language_code_allow_list,activity_type_id_allow_list,official,created_at,updated_at) values
 ('f6000000-0000-4000-8000-000000000006','11111111-1111-4111-8111-111111111111','Reader One',false,'2026-09-01','2026-09-11','2026-09-01','Grace boundary','{eng}','{1}',false,'2026-01-01','2026-01-01'),
 ('f7000000-0000-4000-8000-000000000007','11111111-1111-4111-8111-111111111111','Reader One',false,'2026-09-01','2026-09-30','2026-09-01','Wrong language','{jpn}','{1}',false,'2026-01-01','2026-01-01'),
 ('f8000000-0000-4000-8000-000000000008','11111111-1111-4111-8111-111111111111','Reader One',false,'2026-09-01','2026-09-30','2026-09-01','Wrong activity','{eng}','{5}',false,'2026-01-01','2026-01-01');
insert into contest_registrations(id,contest_id,user_id,language_codes) values
 ('e6000000-0000-4000-8000-000000000006','f6000000-0000-4000-8000-000000000006','11111111-1111-4111-8111-111111111111','{eng}'),
 ('e7000000-0000-4000-8000-000000000007','f7000000-0000-4000-8000-000000000007','11111111-1111-4111-8111-111111111111','{jpn}'),
 ('e8000000-0000-4000-8000-000000000008','f8000000-0000-4000-8000-000000000008','11111111-1111-4111-8111-111111111111','{eng}');

-- Logs dated the day before the contests above start: one with no submissions, one submitted before the API checked the date.
insert into logs (id,user_id,language_code,log_activity_id,unit_key,amount,modifier,duration_seconds,computed_score,eligible_official_leaderboard,description,created_at,updated_at) values
 ('d6000000-0000-4000-8000-000000000006','11111111-1111-4111-8111-111111111111','eng',1,'pages',4,1,120,4,false,'before the contests','2026-08-31','2026-08-31'),
 ('d7000000-0000-4000-8000-000000000007','11111111-1111-4111-8111-111111111111','eng',1,'pages',4,1,120,4,false,'submitted before the contests','2026-08-31','2026-08-31');
insert into contest_logs (contest_id, log_id, unit_key, amount, modifier, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, 'pages', 4, 1, 120, 4, logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f0000000-0000-4000-8000-000000000001','d7000000-0000-4000-8000-000000000007'),
  ('f0000000-0000-4000-8000-000000000004','d7000000-0000-4000-8000-000000000007')
) as v (contest_id, log_id)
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
