-- Branch-only contest data the API cannot create: it attaches logs only to started, unfinished contests and
-- locks scoring from a contest's first day.
\if :{?tenant}
\else
  do $$ begin raise exception 'tenant psql variable is required'; end $$;
\endif

begin;
select set_config('tadoku.tenant', :'tenant', true);
select current_user = 'tadoku'
       and :'tenant' ~ '^tadoku/[a-z0-9][a-z0-9-]*-[0-9a-f]{8}$'
       and exists(select from tenants where key = :'tenant' and kind = 'test') as allowed
\gset
\if :allowed
\else
  do $$ begin raise exception 'refusing seed outside a registered branch tenant with the runtime role'; end $$;
\endif
commit;

\ir /seed/immersion.sql
\ir /seed/content.sql

-- Sixty participants scoring far above anyone who logs a little in the seeded round, so a browser test's learner ranks
-- below the first standings page. Accounts cannot do this: registration allows ten per tenant and client IP.
begin;
select set_config('tadoku.tenant', :'tenant', true);

with field as (
  select
    n,
    uuid_generate_v5('00000000-0000-4000-8000-000000000401'::uuid, :'tenant' || '/user/' || n) as user_id,
    uuid_generate_v5('00000000-0000-4000-8000-000000000402'::uuid, :'tenant' || '/registration/' || n) as registration_id,
    uuid_generate_v5('00000000-0000-4000-8000-000000000101'::uuid, :'tenant') as contest_id
  from generate_series(1, 60) as n
), field_users as (
  insert into users (tenant, id, display_name, created_at, updated_at)
  select :'tenant', user_id, 'Field Reader ' || n, now(), now()
  from field
  on conflict (tenant, id) do nothing
), field_accounts as (
  -- A public profile needs an account. The unusable password hash means nobody can sign in to these.
  insert into accounts (tenant, user_id, email, email_normalized, password_hash, created_at, updated_at)
  select :'tenant', user_id, 'field-reader-' || n || '@example.invalid', 'field-reader-' || n || '@example.invalid', '!', now(), now()
  from field
  on conflict (tenant, user_id) do nothing
), field_registrations as (
  insert into contest_registrations (tenant, id, contest_id, user_id, language_codes, created_at, updated_at)
  select :'tenant', registration_id, contest_id, user_id, array['jpn']::varchar(10)[], now(), now()
  from field
  on conflict (tenant, user_id, contest_id) do nothing
)
insert into logs (
  tenant, id, user_id, language_code, log_activity_id, unit_key, "description", amount, modifier, computed_score,
  eligible_official_leaderboard, duration_seconds, created_at, updated_at
)
select :'tenant', uuid_generate_v5('00000000-0000-4000-8000-000000000403'::uuid, :'tenant' || '/log/' || n),
  user_id, 'jpn', 1, 'pages', 'Seeded field reading', 1000 + n, 1, 1000 + n, true, null, now(), now()
from field
on conflict (tenant, id) do nothing;

insert into contest_logs (
  tenant, contest_id, log_id, unit_key, amount, modifier, duration_seconds, computed_score,
  user_id, language_code, log_activity_id, tags, log_created_at
)
select :'tenant', uuid_generate_v5('00000000-0000-4000-8000-000000000101'::uuid, :'tenant'),
  logs.id, 'pages', 1000 + n, 1, null, 1000 + n,
  uuid_generate_v5('00000000-0000-4000-8000-000000000401'::uuid, :'tenant' || '/user/' || n), 'jpn', 1, '{}', logs.created_at
from generate_series(1, 60) as field(n)
join logs on logs.tenant = :'tenant'
  and logs.id = uuid_generate_v5('00000000-0000-4000-8000-000000000403'::uuid, :'tenant' || '/log/' || n)
on conflict (tenant, contest_id, log_id) do nothing;

commit;

-- A finished round holding a Dev Reader log, and a started round scored by its own override rule set. The API attaches
-- logs only to started, unfinished contests and refuses scoring changes from a contest's first day, so no run can
-- create either one.
begin;
select set_config('tadoku.tenant', :'tenant', true);

select
  uuid_generate_v5('00000000-0000-4000-8000-000000000104'::uuid, :'tenant') as finished_contest_id,
  uuid_generate_v5('00000000-0000-4000-8000-000000000204'::uuid, :'tenant') as finished_registration_id,
  uuid_generate_v5('00000000-0000-4000-8000-000000000304'::uuid, :'tenant') as finished_log_id,
  uuid_generate_v5('00000000-0000-4000-8000-000000000105'::uuid, :'tenant') as scoring_contest_id,
  uuid_generate_v5('00000000-0000-4000-8000-000000000501'::uuid, :'tenant') as scoring_rule_set_id
\gset

insert into contests (
  tenant, id, owner_user_id, owner_user_display_name, "private", contest_start, contest_end, registration_end, title,
  "description", language_code_allow_list, activity_type_id_allow_list, official, created_at, updated_at
)
values
  (
    :'tenant', :'finished_contest_id'::uuid, :'admin_user_id'::uuid, 'Dev Admin', false,
    current_date - 14, current_date - 7, current_date - 7, 'Dev Finished Round',
    'A seeded community contest that has ended.', array['jpn']::varchar(10)[], array[1, 2]::integer[], false, now(), now()
  ),
  (
    :'tenant', :'scoring_contest_id'::uuid, :'admin_user_id'::uuid, 'Dev Admin', false,
    current_date, current_date + 30, current_date + 30, 'Dev Scoring Round',
    'A seeded community contest with its own scoring rules.', array['jpn']::varchar(10)[], array[1, 2]::integer[], false, now(), now()
  )
on conflict (tenant, id) do nothing;

insert into permission_relationships (tenant, object_type, object_id, relation, subject_type, subject_id)
values
  (:'tenant', 'contest', :'finished_contest_id'::uuid::text, 'owners', 'user', :'admin_user_id'::uuid::text),
  (:'tenant', 'contest', :'scoring_contest_id'::uuid::text, 'owners', 'user', :'admin_user_id'::uuid::text)
on conflict do nothing;

insert into contest_registrations (tenant, id, contest_id, user_id, language_codes, created_at, updated_at)
values (
  :'tenant', :'finished_registration_id'::uuid, :'finished_contest_id'::uuid, :'reader_user_id'::uuid,
  array['jpn']::varchar(10)[], now(), now()
)
on conflict (tenant, user_id, contest_id) do nothing;

insert into logs (
  tenant, id, user_id, language_code, log_activity_id, unit_key, "description", amount, modifier, computed_score,
  eligible_official_leaderboard, duration_seconds, created_at, updated_at
)
values (
  :'tenant', :'finished_log_id'::uuid, :'reader_user_id'::uuid, 'jpn', 1, 'pages', 'Finished round reading', 10, 1, 10,
  false, null, current_date - 10 + time '12:00', current_date - 10 + time '12:00'
)
on conflict (tenant, id) do nothing;

insert into contest_logs (tenant, contest_id, log_id, unit_key, amount, modifier, duration_seconds, computed_score, user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
select v.tenant::text, v.contest_id::uuid, v.log_id::uuid, v.unit_key::text, v.amount::real, v.modifier::real, v.duration_seconds::integer, v.computed_score::real,
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
from (values
  (:'tenant', :'finished_contest_id'::uuid, :'finished_log_id'::uuid, 'pages', 10, 1, null, 10)
) as v (tenant, contest_id, log_id, unit_key, amount, modifier, duration_seconds, computed_score)
inner join logs
  on logs.tenant = v.tenant
  and logs.id = v.log_id::uuid
on conflict (tenant, contest_id, log_id) do nothing;

-- Reading scores three points a page, doubled when tagged webv3-bonus; every other input falls back to the platform
-- version that was active when the tenant was seeded.
insert into scoring_rule_sets (
  tenant, id, scope, contest_id, version, status, mode, fallback_rule_set_id, created_at, published_at
)
select
  :'tenant', :'scoring_rule_set_id'::uuid, 'contest', :'scoring_contest_id'::uuid, 1, 'published', 'override',
  active_rule_set_id, now(), now()
from platform_scoring_config
on conflict (tenant, id) do nothing;

insert into scoring_rules (tenant, rule_set_id, priority, stackable, activity_id, tag, score_source, rate)
values
  (:'tenant', :'scoring_rule_set_id'::uuid, 0, false, 1, null, 'amount', 3),
  (:'tenant', :'scoring_rule_set_id'::uuid, 10, true, 1, 'webv3-bonus', 'amount', 2)
on conflict (tenant, rule_set_id, priority) do nothing;

update contests
set scoring_rule_set_id = :'scoring_rule_set_id'::uuid
where id = :'scoring_contest_id'::uuid
  and scoring_rule_set_id is null;

commit;

-- Twenty-one sign-ins in the last 90 days for Field Reader 2, one more than the admin Sign-ins tab's page, so a browser
-- test can open its second page. Logins allow ten per account in 15 minutes, so no run can create them. The oldest has
-- neither an address nor a user agent. They are 1 to 21 days old at seeding, so a tenant older than 69 days lists fewer.
begin;
select set_config('tadoku.tenant', :'tenant', true);

with reader as (
  select uuid_generate_v5('00000000-0000-4000-8000-000000000401'::uuid, :'tenant' || '/user/2') as user_id
)
insert into sign_ins (tenant, user_id, signed_in_at, method, browser, browser_major_version, os, ip_address, user_agent)
select
  :'tenant',
  reader.user_id,
  now() - n * interval '1 day',
  (array['password', 'recovery_link', 'registration'])[least(n, 21) / 10 + 1],
  'firefox',
  146,
  'linux',
  case
    when n < 21 then ('198.51.100.' || n)::inet
  end,
  case
    when n < 21 then 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0'
  end
from reader, generate_series(1, 21) as n
where not exists (select from sign_ins where sign_ins.user_id = reader.user_id);

commit;
