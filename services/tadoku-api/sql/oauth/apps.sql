-- name: LockAppOwner :exec
select pg_advisory_xact_lock(hashtextextended(
  'oauth-apps:' || current_setting('tadoku.tenant') || ':' || sqlc.arg('owner_user_id')::uuid::text,
  0
));

-- name: CountOwnedApps :one
select count(*)
from oauth_apps
where tenant = current_setting('tadoku.tenant')
  and owner_user_id = @owner_user_id;

-- name: InsertApp :exec
insert into oauth_apps (id, owner_user_id, name, client_id, client_secret_hash, scopes, redirect_uris, published, created_at)
values (
  @id,
  @owner_user_id,
  @name,
  @client_id,
  sqlc.narg('client_secret_hash'),
  @scopes::text[],
  @redirect_uris::text[],
  @published,
  @created_at
);

-- name: ListOwnedApps :many
select
  oauth_apps.id,
  oauth_apps.name,
  oauth_apps.client_id,
  (oauth_apps.client_secret_hash is not null)::boolean as has_secret,
  oauth_apps.scopes,
  oauth_apps.redirect_uris,
  oauth_apps.published,
  oauth_apps.status,
  oauth_apps.status_reason,
  oauth_apps.status_changed_at,
  oauth_apps.created_at,
  (
    select count(*)
    from oauth_grants
    where oauth_grants.tenant = oauth_apps.tenant
      and oauth_grants.app_id = oauth_apps.id
      and oauth_grants.state = 'active'
  ) as connected_users
from oauth_apps
where oauth_apps.tenant = current_setting('tadoku.tenant')
  and oauth_apps.owner_user_id = @owner_user_id
  and (sqlc.narg('id')::uuid is null or oauth_apps.id = sqlc.narg('id')::uuid)
order by oauth_apps.created_at desc, oauth_apps.id;

-- name: FindPublishedApp :one
select name, owner_user_id, scopes, (status = 'approved')::boolean as reviewed
from oauth_apps
where tenant = current_setting('tadoku.tenant')
  and id = @id
  and published
  and status in ('needs_review', 'approved');

-- name: LockOwnedApp :one
select name, status, status_reason, status_changed_at, (client_secret_hash is not null)::boolean as has_secret
from oauth_apps
where tenant = current_setting('tadoku.tenant')
  and owner_user_id = @owner_user_id
  and id = @id
for update;

-- name: UpdateAppSettings :exec
update oauth_apps
set scopes = @scopes::text[],
  redirect_uris = @redirect_uris::text[],
  published = published or @publish::boolean
where tenant = current_setting('tadoku.tenant')
  and id = @id;

-- name: UpdateAppSecret :exec
update oauth_apps
set client_secret_hash = @client_secret_hash
where tenant = current_setting('tadoku.tenant')
  and id = @id;

-- name: DeleteApp :exec
delete from oauth_apps
where tenant = current_setting('tadoku.tenant')
  and id = @id;

-- name: ListConnections :many
select
  oauth_apps.id as app_id,
  oauth_apps.name as app_name,
  oauth_apps.owner_user_id,
  oauth_apps.status,
  oauth_apps.status_reason,
  oauth_apps.status_changed_at,
  oauth_apps.published,
  oauth_grants.allow_log_attribution,
  oauth_grants.scopes as grant_scopes,
  oauth_apps.scopes as app_scopes,
  oauth_grants.created_at,
  oauth_grants.last_used_at
from oauth_grants
join oauth_apps
  on oauth_apps.tenant = oauth_grants.tenant
  and oauth_apps.id = oauth_grants.app_id
where oauth_grants.tenant = current_setting('tadoku.tenant')
  and oauth_grants.user_id = @user_id
  and oauth_grants.state = 'active'
  and oauth_apps.status <> 'rejected'
order by oauth_grants.created_at desc, oauth_apps.id;

-- name: AllowLogAttribution :one
update oauth_grants
set allow_log_attribution = true
from oauth_apps
where oauth_grants.tenant = current_setting('tadoku.tenant')
  and oauth_grants.user_id = @user_id
  and oauth_grants.app_id = @app_id
  and oauth_grants.state = 'active'
  and 'logs:write' = any(oauth_grants.scopes)
  and oauth_apps.tenant = oauth_grants.tenant
  and oauth_apps.id = oauth_grants.app_id
  and oauth_apps.published
  and oauth_apps.status in ('needs_review', 'approved')
  and 'logs:write' = any(oauth_apps.scopes)
returning oauth_grants.id;

-- name: TouchGrant :exec
update oauth_grants
set last_used_at = @used_at
where tenant = current_setting('tadoku.tenant')
  and id = @id
  and (last_used_at is null or last_used_at < @stale_before);

-- name: ListApps :many
select
  oauth_apps.id,
  oauth_apps.owner_user_id,
  oauth_apps.name,
  oauth_apps.client_id,
  (oauth_apps.client_secret_hash is not null)::boolean as has_secret,
  oauth_apps.scopes,
  oauth_apps.redirect_uris,
  oauth_apps.status,
  oauth_apps.status_reason,
  oauth_apps.status_changed_at,
  oauth_apps.created_at,
  usage.connected_users,
  usage.last_used_at
from oauth_apps
cross join lateral (
  select
    count(*) filter (where oauth_grants.state = 'active') as connected_users,
    max(oauth_grants.last_used_at)::timestamptz as last_used_at
  from oauth_grants
  where oauth_grants.tenant = oauth_apps.tenant
    and oauth_grants.app_id = oauth_apps.id
) as usage
where oauth_apps.tenant = current_setting('tadoku.tenant')
  and (sqlc.narg('id')::uuid is null or oauth_apps.id = sqlc.narg('id')::uuid)
order by oauth_apps.created_at desc, oauth_apps.id;

-- name: LockApp :one
select owner_user_id, name, status, approved_at
from oauth_apps
where tenant = current_setting('tadoku.tenant')
  and id = @id
for update;

-- name: UpdateAppStatus :exec
update oauth_apps
set status = @status,
  approved_at = sqlc.narg('approved_at'),
  status_reason = sqlc.narg('status_reason'),
  status_changed_at = sqlc.narg('status_changed_at')
where tenant = current_setting('tadoku.tenant')
  and id = @id;

-- name: RevokeAppGrants :exec
update oauth_grants
set state = 'revoked',
  revoked_at = @revoked_at
where tenant = current_setting('tadoku.tenant')
  and app_id = @app_id
  and state = 'active';

-- name: RevokeAppTokens :exec
update oauth_tokens
set revoked_at = @revoked_at
from oauth_grants
where oauth_tokens.tenant = current_setting('tadoku.tenant')
  and oauth_grants.tenant = oauth_tokens.tenant
  and oauth_grants.id = oauth_tokens.grant_id
  and oauth_grants.app_id = @app_id
  and oauth_tokens.revoked_at is null;

-- name: RevokeUserGrants :many
with locked as (
  select active.id
  from oauth_grants as active
  where active.tenant = current_setting('tadoku.tenant')
    and active.user_id = @user_id
    and active.state = 'active'
  order by active.id
  for update
)
update oauth_grants
set state = 'revoked',
  revoked_at = @revoked_at
from locked
where oauth_grants.tenant = current_setting('tadoku.tenant')
  and oauth_grants.id = locked.id
returning oauth_grants.id, oauth_grants.app_id;

-- name: RevokeUserTokens :exec
update oauth_tokens
set revoked_at = @revoked_at
from oauth_grants
where oauth_tokens.tenant = current_setting('tadoku.tenant')
  and oauth_grants.tenant = oauth_tokens.tenant
  and oauth_grants.id = oauth_tokens.grant_id
  and oauth_grants.user_id = @user_id
  and oauth_tokens.revoked_at is null;

-- name: AppSuspended :one
select exists (
  select 1
  from oauth_apps
  where tenant = current_setting('tadoku.tenant')
    and id = @id
    and status = 'suspended'
);
