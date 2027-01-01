insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Branch Reader', '2026-01-01', '2026-01-01');

insert into contests (
  id, owner_user_id, owner_user_display_name, private, contest_start, contest_end,
  registration_end, title, language_code_allow_list, activity_type_id_allow_list, official,
  created_at, updated_at
) values
  ('f1000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Branch Reader', false,
   '2026-09-01', '2026-09-30', '2026-09-20', 'Branch contest', '{eng,jpn}', '{1}', false,
   '2026-01-01', '2026-01-01');

insert into logs (
  id, user_id, language_code, log_activity_id, unit_key, amount,
  modifier, computed_score, eligible_official_leaderboard, description, created_at, updated_at
) values
  ('d1000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'eng', 1,
   'pages', 7, 1, 14, false,
   'Branch-only preview', '2026-09-12', '2026-09-12');

insert into contest_logs (contest_id, log_id, unit_key, amount, modifier, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.unit_key::text, v.amount::real, v.modifier::real, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'pages', 7, 8, 56)
) as v (contest_id, log_id, unit_key, amount, modifier, computed_score)
inner join logs on logs.id = v.log_id::uuid;

insert into log_tags (log_id, user_id, tag) values
  ('d1000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'branch');

insert into contest_events (id, contest_id, log_id, event, occurred_at) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5', 'f1000000-0000-4000-8000-000000000001',
   'd1000000-0000-4000-8000-000000000001', 'log.submitted', '2026-09-12T12:03:00Z');

-- Like the application, logs.tags carries each log's tags, sorted.
update logs
set tags = log_tag_sets.tags
from (
  select log_tags.log_id, array_agg(log_tags.tag::text order by log_tags.tag collate "C") as tags
  from log_tags
  group by log_tags.log_id
) as log_tag_sets
where logs.id = log_tag_sets.log_id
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
where logs.id = contest_logs.log_id
  and (
    contest_logs.user_id, contest_logs.language_code, contest_logs.log_activity_id, contest_logs.tags,
    contest_logs.log_deleted_at, contest_logs.log_created_at
  ) is distinct from (
    logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
  );
