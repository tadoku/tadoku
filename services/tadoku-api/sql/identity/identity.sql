-- name: RegisterAccount :exec
with new_user as (
  insert into users (id, display_name, created_at, updated_at)
  values (sqlc.arg(user_id), sqlc.arg(display_name), sqlc.arg(now), sqlc.arg(now))
  returning tenant, id, created_at, updated_at
), new_account as (
  insert into accounts (tenant, user_id, email, email_normalized, password_hash, created_at, updated_at)
  select tenant, id, sqlc.arg(email), sqlc.arg(email_normalized), sqlc.arg(password_hash),
    created_at at time zone 'UTC', updated_at at time zone 'UTC'
  from new_user
  returning tenant, user_id
), new_session as (
  insert into sessions (tenant, token_hash, user_id, authenticated_at, expires_at, created_at)
  select tenant, sqlc.arg(token_hash), user_id, sqlc.arg(authenticated_at), sqlc.arg(expires_at),
    sqlc.arg(authenticated_at)
  from new_account
  returning tenant, user_id, authenticated_at
)
insert into sign_ins (
  tenant, user_id, signed_in_at, method, browser, browser_major_version, os, ip_address, user_agent
)
select tenant, user_id, authenticated_at, sqlc.arg(method), sqlc.arg(browser),
  sqlc.narg(browser_major_version), sqlc.arg(os), sqlc.narg(ip_address), sqlc.narg(user_agent)
from new_session;

-- name: FindCredentials :one
select a.user_id, a.email, u.display_name, a.created_at, a.password_hash,
  a.state, u.deleted_at, u.deletion_locked_at
from accounts a
join users u on u.tenant = a.tenant
  and u.id = a.user_id
where a.email_normalized = sqlc.arg(email_normalized);

-- name: CreateSession :execrows
with new_session as (
  insert into sessions (token_hash, user_id, authenticated_at, expires_at, created_at)
  select sqlc.arg(token_hash), a.user_id, sqlc.arg(authenticated_at), sqlc.arg(expires_at), sqlc.arg(authenticated_at)
  from accounts a
  join users u on u.tenant = a.tenant
    and u.id = a.user_id
  where a.user_id = sqlc.arg(user_id)
    and a.state = 'active'
    and u.deleted_at is null
    and u.deletion_locked_at is null
    and a.password_hash = sqlc.arg(password_hash)
  for update of a
  returning tenant, user_id, authenticated_at
)
insert into sign_ins (
  tenant, user_id, signed_in_at, method, browser, browser_major_version, os, ip_address, user_agent
)
select tenant, user_id, authenticated_at, sqlc.arg(method), sqlc.arg(browser),
  sqlc.narg(browser_major_version), sqlc.arg(os), sqlc.narg(ip_address), sqlc.narg(user_agent)
from new_session;

-- name: FindSession :one
select a.user_id, a.email, u.display_name, a.created_at, s.authenticated_at, s.expires_at,
  a.state, u.deleted_at, u.deletion_locked_at
from sessions s
join accounts a on a.tenant = s.tenant
  and a.user_id = s.user_id
join users u on u.tenant = a.tenant
  and u.id = a.user_id
where s.token_hash = sqlc.arg(token_hash)
  and s.expires_at > sqlc.arg(now);

-- name: DeleteSession :exec
delete from sessions where token_hash = sqlc.arg(token_hash);

-- name: LockRecoveryAccount :one
select a.user_id, a.email, u.display_name, a.created_at, a.password_hash,
  a.state, u.deleted_at, u.deletion_locked_at
from accounts a
join users u on u.tenant = a.tenant
  and u.id = a.user_id
where a.email_normalized = sqlc.arg(email_normalized)
  and a.state = 'active'
  and u.deleted_at is null
  and u.deletion_locked_at is null
for update of a;

-- name: LockAccount :one
select a.user_id, a.email, u.display_name, a.created_at, a.password_hash,
  a.state, u.deleted_at, u.deletion_locked_at
from accounts a
join users u on u.tenant = a.tenant
  and u.id = a.user_id
where a.user_id = sqlc.arg(user_id)
  and a.state = 'active'
  and u.deleted_at is null
  and u.deletion_locked_at is null
for update of a;

-- name: CreateRecoveryToken :exec
insert into recovery_tokens (token_hash, user_id, expires_at)
values (sqlc.arg(token_hash), sqlc.arg(user_id), sqlc.arg(expires_at));

-- name: RecoveryAccount :one
select user_id from recovery_tokens where token_hash = sqlc.arg(token_hash);

-- name: UseRecoveryToken :execrows
update recovery_tokens
set used_at = sqlc.arg(now)
where token_hash = sqlc.arg(token_hash)
  and used_at is null
  and expires_at > sqlc.arg(now);

-- name: InvalidateRecoveryTokens :exec
update recovery_tokens
set used_at = sqlc.arg(now)
where user_id = sqlc.arg(user_id)
  and used_at is null;

-- name: RevokeOtherSessions :exec
delete from sessions
where user_id = sqlc.arg(user_id)
  and token_hash <> sqlc.arg(keep_token_hash);

-- name: LockAccountForRequest :exec
select a.user_id
from accounts a
join users u on u.tenant = a.tenant
  and u.id = a.user_id
where a.user_id = sqlc.arg(user_id)
  and u.deleted_at is null
  and u.deletion_locked_at is null
for update of a;

-- name: LockAccountForDeletion :exec
select user_id from accounts where user_id = sqlc.arg(user_id) for update;

-- name: AccountHasEmail :one
select exists (
  select 1
  from accounts
  where user_id = sqlc.arg(user_id)
    and email_normalized = sqlc.arg(email_normalized)
)::boolean;

-- name: DeleteAccount :one
with deleted_recovery_tokens as (
  delete from recovery_tokens where recovery_tokens.user_id = sqlc.arg(user_id)::uuid
), deleted_sessions as (
  delete from sessions where sessions.user_id = sqlc.arg(user_id)::uuid
)
delete from accounts
where accounts.user_id = sqlc.arg(user_id)::uuid
returning accounts.email;

-- name: DeleteExpiredCredentials :one
with expired_sessions as (
  delete from sessions
  where token_hash in (
    select expired.token_hash
    from sessions as expired
    where expired.expires_at < sqlc.arg(now)
    limit sqlc.arg(batch_size)::integer
    for update skip locked
  )
  returning 1
), expired_recovery_tokens as (
  delete from recovery_tokens
  where token_hash in (
    select expired.token_hash
    from recovery_tokens as expired
    where expired.expires_at < sqlc.arg(now)
    limit sqlc.arg(batch_size)::integer
    for update skip locked
  )
  returning 1
)
select
  (select count(*) from expired_sessions)::integer as sessions,
  (select count(*) from expired_recovery_tokens)::integer as recovery_tokens;

-- name: PurgeSignIns :exec
delete from sign_ins as expired
where expired.signed_in_at < sqlc.arg(cutoff)
  and (expired.tenant, expired.user_id, expired.signed_in_at, expired.id) in (
    select old.tenant, old.user_id, old.signed_in_at, old.id
    from sign_ins as old
    where old.signed_in_at < sqlc.arg(cutoff)
    order by old.signed_in_at
    limit sqlc.arg(batch_size)::integer
    for update skip locked
  );

-- name: ListSignIns :many
with recent as (
  select
    sign_ins.id,
    sign_ins.signed_in_at,
    sign_ins.method,
    sign_ins.browser,
    sign_ins.browser_major_version,
    sign_ins.os,
    sign_ins.ip_address,
    sign_ins.user_agent
  from sign_ins
  where
    sign_ins.user_id = sqlc.arg(user_id)
    and sign_ins.signed_in_at >= sqlc.arg(cutoff)
), page as (
  select
    recent.id,
    recent.signed_in_at,
    recent.method,
    recent.browser,
    recent.browser_major_version,
    recent.os,
    recent.ip_address,
    recent.user_agent
  from recent
  order by recent.signed_in_at desc, recent.id desc
  limit sqlc.arg(page_size)::integer
  offset sqlc.arg(start_from)::integer
), total as (
  select count(*) as total_size
  from recent
)
select
  page.signed_in_at,
  page.method,
  page.browser,
  page.browser_major_version,
  page.os,
  page.ip_address,
  page.user_agent,
  total.total_size
from total
left join page on true
order by page.signed_in_at desc, page.id desc;

-- name: UpdateAccountEmail :exec
update accounts
set email = sqlc.arg(email), email_normalized = sqlc.arg(email), updated_at = sqlc.arg(now)
where user_id = sqlc.arg(user_id);

-- name: UpdateDisplayName :exec
update users
set display_name = sqlc.arg(display_name), updated_at = sqlc.arg(now)
where id = sqlc.arg(user_id);

-- name: UpdateAccountPassword :exec
update accounts
set password_hash = sqlc.arg(password_hash), updated_at = sqlc.arg(now)
where user_id = sqlc.arg(user_id);

-- name: DevelopmentAccountExists :one
select exists (
  select 1
  from accounts
  where tenant = current_setting('tadoku.tenant')
    and user_id = sqlc.arg(user_id)
);

-- name: InsertDevelopmentUser :exec
insert into users (tenant, id, display_name, created_at, updated_at)
values (
  current_setting('tadoku.tenant'),
  sqlc.arg(id),
  sqlc.arg(display_name),
  least((
    select created_at
    from users
    where tenant = 'tadoku/prod'
      and id = sqlc.arg(id)
  ), now() at time zone 'UTC' - interval '2 months'),
  now() at time zone 'UTC'
)
on conflict (tenant, id) do nothing;

-- name: InsertDevelopmentAccount :exec
insert into accounts (tenant, user_id, email, email_normalized, password_hash, created_at)
select tenant, id, sqlc.arg(email), sqlc.arg(email), sqlc.arg(password_hash), created_at at time zone 'UTC'
from users
where tenant = current_setting('tadoku.tenant')
  and id = sqlc.arg(user_id)
  and deleted_at is null
  and deletion_locked_at is null
on conflict (tenant, user_id) do nothing;

-- name: ReadDisplayName :one
select display_name
from users
where id = sqlc.arg(user_id);
