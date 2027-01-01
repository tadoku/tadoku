delete from platform_scoring_config;
delete from scoring_rules;
delete from scoring_rule_sets;

insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Reader One', '2026-01-01', '2026-01-01'),
  ('44444444-4444-4444-8444-444444444444', 'Reader Two', '2026-01-01', '2026-01-01');

insert into scoring_rule_sets (id, scope, version, status, created_at, published_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'platform', 1, 'published',
   '2026-01-01', '2026-01-02');

insert into scoring_rules (
  id, rule_set_id, priority, stackable, activity_id, unit_key, score_source, rate
) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001',
   1, false, 1, 'pages', 'amount', 2);

insert into platform_scoring_config (singleton, active_rule_set_id) values
  (true, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001');

insert into contests (
  id, owner_user_id, owner_user_display_name, private, contest_start, contest_end,
  registration_end, title, language_code_allow_list, activity_type_id_allow_list, official,
  created_at, updated_at
) values
  ('f0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Reader One', false,
   '2026-09-01', '2026-09-30', '2026-09-20', 'Contest X', '{eng,jpn}', '{1}', false,
   '2026-01-01', '2026-01-01'),
  ('f0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'Reader One', true,
   '2026-09-01', '2026-09-30', '2026-09-20', 'Contest Y', '{eng,jpn}', '{1}', false,
   '2026-01-01', '2026-01-01');

insert into scoring_rule_sets (
  id, scope, contest_id, version, status, mode, created_at, published_at
) values
  ('cccccccc-cccc-4ccc-8ccc-000000000001', 'contest', 'f0000000-0000-4000-8000-000000000001',
   1, 'published', 'replace', '2026-01-01', '2026-01-02');

insert into scoring_rules (
  id, rule_set_id, priority, stackable, activity_id, unit_key, score_source, rate
) values
  ('dddddddd-dddd-4ddd-8ddd-000000000001', 'cccccccc-cccc-4ccc-8ccc-000000000001',
   1, false, 1, 'pages', 'amount', 4);

update contests set scoring_rule_set_id = 'cccccccc-cccc-4ccc-8ccc-000000000001'
where id = 'f0000000-0000-4000-8000-000000000001';

insert into contest_registrations (id, contest_id, user_id, language_codes) values
  ('e0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '{eng,jpn}'),
  ('e0000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', '{eng,jpn}');

insert into logs (
  id, user_id, language_code, log_activity_id, unit_key, amount, modifier,
  computed_score, eligible_official_leaderboard, description, created_at, updated_at
) values
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'eng', 1,
   'pages', 10, 1, 20, false,
   'unchanged', '2026-09-12', '2026-09-12'),
  ('d0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'jpn', 1,
   'pages', 5, 1, 10, false,
   'Japanese log', '2026-09-12', '2026-09-12'),
  ('d0000000-0000-4000-8000-000000000003', '44444444-4444-4444-8444-444444444444', 'eng', 1,
   'pages', 3, 1, 6, false,
   'Other user log', '2026-09-12', '2026-09-12'),
  ('d0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'jpn', 1,
   'pages', 5, 1, 10, false, 'Registered', '2026-09-12', '2026-09-12'),
  ('d0000000-0000-4000-8000-000000000005', '44444444-4444-4444-8444-444444444444', 'jpn', 1,
   'pages', 5, 1, 10, false, 'Without registration', '2026-09-12', '2026-09-12');

insert into contest_logs (contest_id, log_id, unit_key, amount, modifier, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.unit_key::text, v.amount::real, v.modifier::real, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'pages', 10, 1, 40),
  ('f0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001', 'pages', 10, 1, 20),
  ('f0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000002', 'pages', 5, 1, 10),
  ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002', 'pages', 5, 1, 20),
  ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000003', 'pages', 3, 1, 12)
) as v (contest_id, log_id, unit_key, amount, modifier, computed_score)
inner join logs on logs.id = v.log_id::uuid;

insert into log_tags (log_id, user_id, tag) values
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'book');

update contests set contest_end = '2026-09-10', registration_end = '2026-09-01'
where id = 'f0000000-0000-4000-8000-000000000001';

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

update contest_logs
set corrected_at = '2026-09-09',
  corrected_description = case
    when log_id = 'd0000000-0000-4000-8000-000000000003' then 'Contest description'
  end
where contest_id = 'f0000000-0000-4000-8000-000000000001'
  and log_id in ('d0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000003');

-- Only the first writer has a registration. The second edit uses the bulk update for inherited scores.
insert into contest_logs (
  contest_id, log_id, unit_key, amount, modifier, computed_score, user_id, language_code,
  log_activity_id, tags, corrected_at, log_created_at
)
select 'f0000000-0000-4000-8000-000000000002', id, 'pages', 3, 1, 6, user_id, language_code,
  log_activity_id, '{corrected}', '2026-09-12 10:00:00+00', created_at
from logs
where id in ('d0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000005');
