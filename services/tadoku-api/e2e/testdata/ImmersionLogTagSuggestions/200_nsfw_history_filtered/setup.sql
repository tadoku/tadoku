insert into logs (id, user_id, language_code, log_activity_id, duration_seconds, eligible_official_leaderboard, created_at, updated_at, deleted_at) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'jpn', 2, 60, false, '2026-09-01', '2026-09-01', null),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', '11111111-1111-4111-8111-111111111111', 'eng', 2, 60, false, '2026-09-01', '2026-09-01', null),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', '11111111-1111-4111-8111-111111111111', 'jpn', 2, 60, false, '2026-09-01', '2026-09-01', null),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4', '11111111-1111-4111-8111-111111111111', 'fra', 2, 60, false, '2026-09-01', '2026-09-01', '2026-09-02'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5', '44444444-4444-4444-8444-444444444444', 'deu', 2, 60, false, '2026-09-01', '2026-09-01', null);

insert into log_tags (log_id, user_id, tag) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'Anime'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', '11111111-1111-4111-8111-111111111111', 'Anime'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', '11111111-1111-4111-8111-111111111111', 'anime'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'ANIME'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'custom'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', '11111111-1111-4111-8111-111111111111', 'custom'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', '11111111-1111-4111-8111-111111111111', 'custom'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'alpha'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'zebra'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'YouTube'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4', '11111111-1111-4111-8111-111111111111', 'deleted-log-only'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5', '44444444-4444-4444-8444-444444444444', 'other-user-only'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'space tag'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', '100%'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'under_score'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'UpperCase'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', '');

insert into log_tags (log_id, user_id, tag) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'NSFW'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', '11111111-1111-4111-8111-111111111111', 'NSFW'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', '11111111-1111-4111-8111-111111111111', 'NSFW');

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
