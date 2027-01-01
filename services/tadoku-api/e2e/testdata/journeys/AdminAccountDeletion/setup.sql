-- The deleted user is Banned One (33333333-…). User Two (44444444-…) is the bystander. Both users rows match
-- testdata/accounts.sql and come first so that their sessions and recovery tokens can reference them.
insert into tenants (key, kind)
values
  ('e2e/alpha-0000000a', 'test')
on conflict (key) do nothing;

insert into users (tenant, id, display_name, created_at, updated_at) values
  ('tadoku/prod', '33333333-3333-4333-8333-333333333333', 'Banned One', '2026-09-12 12:00:00Z', '2026-09-12 12:00:00Z'),
  ('tadoku/prod', '44444444-4444-4444-8444-444444444444', 'User Two', '2026-08-12 12:00:00Z', '2026-08-12 12:00:00Z'),
  ('tadoku/prod', '99999999-9999-4999-8999-999999999999', 'Other Owner', '2026-01-01', '2026-01-01');

insert into sessions (tenant, token_hash, user_id, authenticated_at, expires_at, created_at) values
  ('tadoku/prod', 'banned-session', '33333333-3333-4333-8333-333333333333', '2026-09-12 11:00:00Z',
   '2026-09-19 11:00:00Z', '2026-09-12 11:00:00Z'),
  ('tadoku/prod', 'user2-session', '44444444-4444-4444-8444-444444444444', '2026-09-12 11:00:00Z',
   '2026-09-19 11:00:00Z', '2026-09-12 11:00:00Z');

-- The account matches testdata/accounts.sql, which then keeps it, so the sign-in below references a real account that
-- the deletion removes.
insert into accounts (tenant, user_id, email, email_normalized, password_hash, created_at, updated_at) values
  ('tadoku/prod', '33333333-3333-4333-8333-333333333333', 'banned@example.test', 'banned@example.test',
   '$2b$04$Kr8WFdLSHO4NBQGmsmwqMe.2VlUTBQIIIXxP6HTw2nPq4IhuQ/P1W', '2026-09-12 12:00:00Z', '2026-09-12 12:00:00Z');

insert into sign_ins (tenant, user_id, signed_in_at, method, browser, browser_major_version, os, ip_address, user_agent)
values
  ('tadoku/prod', '33333333-3333-4333-8333-333333333333', '2026-09-12 11:00:00Z', 'password', 'chrome', 128, 'windows',
   '2001:db8::7', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36');

insert into recovery_tokens (tenant, token_hash, user_id, expires_at) values
  ('tadoku/prod', 'banned-recovery', '33333333-3333-4333-8333-333333333333', '2026-09-12 13:00:00Z'),
  ('tadoku/prod', 'user2-recovery', '44444444-4444-4444-8444-444444444444', '2026-09-12 13:00:00Z');

insert into contests (
  tenant, id, owner_user_id, owner_user_display_name, private, contest_start, contest_end,
  registration_end, title, language_code_allow_list, activity_type_id_allow_list, official,
  created_at, updated_at
) values
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a1', '99999999-9999-4999-8999-999999999999', 'Other Owner', false,
   '2026-08-01', '2026-08-31', '2026-08-31', 'Finished official', '{}', '{1}', true,
   '2026-01-01', '2026-01-01'),
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a2', '99999999-9999-4999-8999-999999999999', 'Other Owner', false,
   '2026-08-25', '2026-09-30', '2026-09-30', 'Running', '{eng}', '{1}', false,
   '2026-01-01', '2026-01-01'),
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a3', '33333333-3333-4333-8333-333333333333', 'Banned One', false,
   '2026-09-01', '2026-09-30', '2026-09-30', 'Organized by the deleted user', '{eng}', '{1}', false,
   '2026-01-01', '2026-01-01'),
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a4', '99999999-9999-4999-8999-999999999999', 'Other Owner', false,
   '2025-12-01', '2025-12-31', '2025-12-31', 'Last year official', '{}', '{1}', true,
   '2025-01-01', '2025-01-01');

insert into contest_registrations (tenant, id, contest_id, user_id, language_codes) values
  ('tadoku/prod', 'e0000000-0000-4000-8000-0000000000b1', 'f0000000-0000-4000-8000-0000000000a1',
   '33333333-3333-4333-8333-333333333333', '{eng}'),
  ('tadoku/prod', 'e0000000-0000-4000-8000-0000000000b2', 'f0000000-0000-4000-8000-0000000000a2',
   '33333333-3333-4333-8333-333333333333', '{eng}'),
  ('tadoku/prod', 'e0000000-0000-4000-8000-0000000000b3', 'f0000000-0000-4000-8000-0000000000a3',
   '33333333-3333-4333-8333-333333333333', '{eng}'),
  ('tadoku/prod', 'e0000000-0000-4000-8000-0000000000b4', 'f0000000-0000-4000-8000-0000000000a4',
   '33333333-3333-4333-8333-333333333333', '{eng}'),
  ('tadoku/prod', 'e0000000-0000-4000-8000-0000000000b5', 'f0000000-0000-4000-8000-0000000000a2',
   '44444444-4444-4444-8444-444444444444', '{eng}'),
  ('tadoku/prod', 'e0000000-0000-4000-8000-0000000000b6', 'f0000000-0000-4000-8000-0000000000a3',
   '44444444-4444-4444-8444-444444444444', '{eng}');

insert into logs (
  tenant, id, user_id, language_code, log_activity_id, duration_seconds, computed_score,
  eligible_official_leaderboard, description, created_at, updated_at, deleted_at
) values
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'eng', 1,
   600, 10, true, 'Finished reading', '2026-08-15', '2026-08-15', null),
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000002', '33333333-3333-4333-8333-333333333333', 'eng', 1,
   300, 5, false, 'Running reading', '2026-09-05', '2026-09-05', null),
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000003', '33333333-3333-4333-8333-333333333333', 'eng', 1,
   900, 15, true, 'Both contests', '2026-08-28', '2026-08-28', null),
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000004', '33333333-3333-4333-8333-333333333333', 'eng', 1,
   120, 2, false, 'No contest', '2026-09-10', '2026-09-10', null),
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000005', '33333333-3333-4333-8333-333333333333', 'eng', 1,
   60, 1, true, 'Deleted earlier', '2026-08-20', '2026-08-20', '2026-08-22'),
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000006', '33333333-3333-4333-8333-333333333333', 'eng', 1,
   1200, 20, true, null, '2025-12-10', '2025-12-10', null),
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000011', '44444444-4444-4444-8444-444444444444', 'eng', 1,
   300, 5, false, 'Bystander reading', '2026-09-06', '2026-09-06', null),
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000012', '44444444-4444-4444-8444-444444444444', 'eng', 1,
   180, 3, true, 'Bystander official', '2026-09-07', '2026-09-07', null),
  ('e2e/alpha-0000000a', 'd0000000-0000-4000-8000-000000000021', '33333333-3333-4333-8333-333333333333', 'eng', 1,
   60, 1, false, 'Other tenant', '2026-09-01', '2026-09-01', null);

insert into contest_logs (tenant, contest_id, log_id, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.tenant::text, v.contest_id::uuid, v.log_id::uuid, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a1', 'd0000000-0000-4000-8000-000000000001', 600, 10),
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a2', 'd0000000-0000-4000-8000-000000000002', 300, 5),
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a1', 'd0000000-0000-4000-8000-000000000003', 900, 15),
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a2', 'd0000000-0000-4000-8000-000000000003', 900, 15),
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a1', 'd0000000-0000-4000-8000-000000000005', 60, 1),
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a4', 'd0000000-0000-4000-8000-000000000006', 1200, 20),
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a2', 'd0000000-0000-4000-8000-000000000011', 300, 5),
  ('tadoku/prod', 'f0000000-0000-4000-8000-0000000000a3', 'd0000000-0000-4000-8000-000000000011', 300, 5)
) as v (tenant, contest_id, log_id, duration_seconds, computed_score)
inner join logs
  on logs.tenant = v.tenant
  and logs.id = v.log_id::uuid;

insert into log_tags (tenant, log_id, user_id, tag) values
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'alpha'),
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'beta'),
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000002', '33333333-3333-4333-8333-333333333333', 'gamma'),
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000004', '33333333-3333-4333-8333-333333333333', 'delta'),
  ('tadoku/prod', 'd0000000-0000-4000-8000-000000000011', '44444444-4444-4444-8444-444444444444', 'bystander'),
  ('e2e/alpha-0000000a', 'd0000000-0000-4000-8000-000000000021', '33333333-3333-4333-8333-333333333333', 'alpha');

insert into emails (tenant, id, template, recipient, params, status, created_at) values
  ('tadoku/prod', 'c0000000-0000-4000-8000-000000000001', 'account.recovery', 'banned@example.test',
   '{"recovery_url":"https://account.tadoku.app/x"}', 'held', '2026-09-11 12:00:00Z');

insert into email_contents (tenant, email_id, subject, text) values
  ('tadoku/prod', 'c0000000-0000-4000-8000-000000000001', 'Recover your Tadoku account', 'Earlier message');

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
