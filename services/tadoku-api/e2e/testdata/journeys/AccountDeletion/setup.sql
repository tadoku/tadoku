-- The deleted user is Reader One (11111111-…), signed in with the session below. User Two (44444444-…) is the
-- bystander. The users row matches the account cast, which runs after this file, so the session can reference it.
insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Reader One', '2025-01-01 00:00:00Z', '2025-01-01 00:00:00Z'),
  ('99999999-9999-4999-8999-999999999999', 'Other Owner', '2026-01-01', '2026-01-01');

-- Test safety: the cookie value is tadoku_session=UlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlI, a synthetic token.
insert into sessions (token_hash, user_id, authenticated_at, expires_at, created_at) values
  ('4458ef18ed1e6d9b4aca3df642ae4e4a2ccac196ff001e453b60c5cf2859c519',
   '11111111-1111-4111-8111-111111111111', '2026-09-12 11:30:00Z', '2026-10-12 11:30:00Z', '2026-09-12 11:30:00Z');

-- The account matches the account cast, which then keeps it, so the sign-in below references a real account that the
-- deletion removes.
insert into accounts (user_id, email, email_normalized, password_hash, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'reader@example.test', 'reader@example.test',
   '$2b$04$Kr8WFdLSHO4NBQGmsmwqMe.2VlUTBQIIIXxP6HTw2nPq4IhuQ/P1W', '2025-01-01 00:00:00Z', '2025-01-01 00:00:00Z');

insert into sign_ins (user_id, signed_in_at, method, browser, browser_major_version, os, ip_address, user_agent) values
  ('11111111-1111-4111-8111-111111111111', '2026-09-12 11:30:00Z', 'password', 'firefox', 130, 'linux',
   '203.0.113.7', 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0');

insert into contests (
  id, owner_user_id, owner_user_display_name, private, contest_start, contest_end,
  registration_end, title, language_code_allow_list, activity_type_id_allow_list, official,
  created_at, updated_at
) values
  ('f0000000-0000-4000-8000-0000000000a1', '99999999-9999-4999-8999-999999999999', 'Other Owner', false,
   '2026-08-01', '2026-08-31', '2026-08-31', 'Finished official', '{}', '{1}', true,
   '2026-01-01', '2026-01-01'),
  ('f0000000-0000-4000-8000-0000000000a2', '99999999-9999-4999-8999-999999999999', 'Other Owner', false,
   '2026-08-25', '2026-09-30', '2026-09-30', 'Running', '{eng}', '{1}', false,
   '2026-01-01', '2026-01-01'),
  ('f0000000-0000-4000-8000-0000000000a3', '11111111-1111-4111-8111-111111111111', 'Reader One', false,
   '2026-09-01', '2026-09-30', '2026-09-30', 'Organized by the deleted user', '{eng}', '{1}', false,
   '2026-01-01', '2026-01-01'),
  ('f0000000-0000-4000-8000-0000000000a4', '99999999-9999-4999-8999-999999999999', 'Other Owner', false,
   '2025-12-01', '2025-12-31', '2025-12-31', 'Last year official', '{}', '{1}', true,
   '2025-01-01', '2025-01-01');

insert into contest_registrations (id, contest_id, user_id, language_codes) values
  ('e0000000-0000-4000-8000-0000000000b1', 'f0000000-0000-4000-8000-0000000000a1',
   '11111111-1111-4111-8111-111111111111', '{eng}'),
  ('e0000000-0000-4000-8000-0000000000b2', 'f0000000-0000-4000-8000-0000000000a2',
   '11111111-1111-4111-8111-111111111111', '{eng}'),
  ('e0000000-0000-4000-8000-0000000000b3', 'f0000000-0000-4000-8000-0000000000a3',
   '11111111-1111-4111-8111-111111111111', '{eng}'),
  ('e0000000-0000-4000-8000-0000000000b4', 'f0000000-0000-4000-8000-0000000000a4',
   '11111111-1111-4111-8111-111111111111', '{eng}'),
  ('e0000000-0000-4000-8000-0000000000b5', 'f0000000-0000-4000-8000-0000000000a2',
   '44444444-4444-4444-8444-444444444444', '{eng}'),
  ('e0000000-0000-4000-8000-0000000000b6', 'f0000000-0000-4000-8000-0000000000a3',
   '44444444-4444-4444-8444-444444444444', '{eng}');

insert into logs (
  id, user_id, language_code, log_activity_id, duration_seconds, computed_score,
  eligible_official_leaderboard, description, created_at, updated_at, deleted_at
) values
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'eng', 1,
   600, 10, true, 'Finished reading', '2026-08-15', '2026-08-15', null),
  ('d0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'eng', 1,
   300, 5, false, 'Running reading', '2026-09-05', '2026-09-05', null),
  ('d0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'eng', 1,
   900, 15, true, 'Both contests', '2026-08-28', '2026-08-28', null),
  ('d0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'eng', 1,
   120, 2, false, 'No contest', '2026-09-10', '2026-09-10', null),
  ('d0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'eng', 1,
   60, 1, true, 'Deleted earlier', '2026-08-20', '2026-08-20', '2026-08-22'),
  ('d0000000-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111', 'eng', 1,
   1200, 20, true, null, '2025-12-10', '2025-12-10', null),
  ('d0000000-0000-4000-8000-000000000011', '44444444-4444-4444-8444-444444444444', 'eng', 1,
   300, 5, false, 'Bystander reading', '2026-09-06', '2026-09-06', null);

insert into contest_logs (contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.contest_id::uuid, v.log_id::uuid, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('f0000000-0000-4000-8000-0000000000a1', 'd0000000-0000-4000-8000-000000000001', 600, 10),
  ('f0000000-0000-4000-8000-0000000000a2', 'd0000000-0000-4000-8000-000000000002', 300, 5),
  ('f0000000-0000-4000-8000-0000000000a1', 'd0000000-0000-4000-8000-000000000003', 900, 15),
  ('f0000000-0000-4000-8000-0000000000a2', 'd0000000-0000-4000-8000-000000000003', 900, 15),
  ('f0000000-0000-4000-8000-0000000000a1', 'd0000000-0000-4000-8000-000000000005', 60, 1),
  ('f0000000-0000-4000-8000-0000000000a4', 'd0000000-0000-4000-8000-000000000006', 1200, 20),
  ('f0000000-0000-4000-8000-0000000000a2', 'd0000000-0000-4000-8000-000000000011', 300, 5),
  ('f0000000-0000-4000-8000-0000000000a3', 'd0000000-0000-4000-8000-000000000011', 300, 5)
) as v (contest_id, log_id, duration_seconds, computed_score)
inner join logs on logs.id = v.log_id::uuid;

insert into log_tags (log_id, user_id, tag) values
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'alpha'),
  ('d0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'beta'),
  ('d0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'gamma'),
  ('d0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'delta'),
  ('d0000000-0000-4000-8000-000000000011', '44444444-4444-4444-8444-444444444444', 'bystander');

insert into emails (id, template, recipient, params, status, created_at) values
  ('c0000000-0000-4000-8000-000000000001', 'account.recovery', 'reader@example.test',
   '{"recovery_url":"https://account.tadoku.app/x"}', 'held', '2026-09-11 12:00:00Z');

insert into email_contents (email_id, subject, text) values
  ('c0000000-0000-4000-8000-000000000001', 'Recover your Tadoku account', 'Earlier message');

update logs
set idempotency_key = keyed.idempotency_key, idempotency_fingerprint = decode(repeat('ab', 32), 'hex')
from (values
  ('d0000000-0000-4000-8000-000000000001'::uuid, 'a0000000-0000-4000-8000-000000000001'::uuid),
  ('d0000000-0000-4000-8000-000000000003'::uuid, 'a0000000-0000-4000-8000-000000000003'::uuid)
) as keyed(log_id, idempotency_key)
where logs.id = keyed.log_id;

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
