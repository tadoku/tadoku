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
insert into oauth_apps (id, owner_user_id, name, client_id, client_secret_hash, scopes, redirect_uris, created_at)
values (
  @id,
  @owner_user_id,
  @name,
  @client_id,
  sqlc.narg('client_secret_hash'),
  @scopes::text[],
  @redirect_uris::text[],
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

-- name: LockOwnedApp :one
select status, (client_secret_hash is not null)::boolean as has_secret
from oauth_apps
where tenant = current_setting('tadoku.tenant')
  and owner_user_id = @owner_user_id
  and id = @id
for update;

-- name: UpdateAppSettings :exec
update oauth_apps
set scopes = @scopes::text[],
  redirect_uris = @redirect_uris::text[]
where tenant = current_setting('tadoku.tenant')
  and id = @id;

-- name: UpdateAppSecret :exec
update oauth_apps
set client_secret_hash = @client_secret_hash
where tenant = current_setting('tadoku.tenant')
  and id = @id;

-- name: DeleteOwnedApp :one
delete from oauth_apps
where tenant = current_setting('tadoku.tenant')
  and owner_user_id = @owner_user_id
  and id = @id
returning name;

-- name: ListConnections :many
select
  oauth_apps.id as app_id,
  oauth_apps.name as app_name,
  oauth_apps.owner_user_id,
  oauth_apps.status,
  oauth_apps.status_reason,
  oauth_apps.status_changed_at,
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

-- name: TouchGrant :exec
update oauth_grants
set last_used_at = sqlc.arg('used_at')::timestamptz
where tenant = current_setting('tadoku.tenant')
  and id = sqlc.arg('id')
  and (last_used_at is null or last_used_at < sqlc.arg('used_at')::timestamptz - interval '1 minute');
