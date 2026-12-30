-- name: InsertDevelopmentApp :exec
insert into oauth_apps (id, owner_user_id, name, client_id, scopes, created_at)
values (@id, @owner_user_id, 'Development app', @client_id, @scopes::text[], @created_at);

-- name: FindLiveAppScopes :one
select scopes
from oauth_apps
where tenant = current_setting('tadoku.tenant')
  and id = @id
  and status in ('needs_review', 'approved')
for share;

-- name: LockGrant :one
select id, state, scopes
from oauth_grants
where tenant = current_setting('tadoku.tenant')
  and user_id = @user_id
  and app_id = @app_id
for update;

-- name: DeleteGrant :exec
delete from oauth_grants
where tenant = current_setting('tadoku.tenant')
  and id = @id;

-- name: InsertGrant :exec
insert into oauth_grants (id, user_id, app_id, scopes, created_at)
values (@id, @user_id, @app_id, @scopes::text[], @created_at);

-- name: UpdateGrantScopes :exec
update oauth_grants
set
  scopes = @scopes::text[],
  allow_log_attribution = allow_log_attribution and 'logs:write' = any(@scopes::text[])
where tenant = current_setting('tadoku.tenant')
  and id = @id;

-- name: InsertAccessToken :exec
insert into oauth_tokens (id, grant_id, lineage_id, kind, token_hash, scopes, created_at, expires_at)
values (@id, @grant_id, @lineage_id, 'access', @token_hash, @scopes::text[], @created_at, @expires_at);

-- name: LockTokenGrant :one
select oauth_grants.id, oauth_grants.user_id, oauth_grants.app_id, oauth_grants.state
from oauth_grants
join oauth_tokens
  on oauth_tokens.tenant = oauth_grants.tenant
  and oauth_tokens.grant_id = oauth_grants.id
where oauth_grants.tenant = current_setting('tadoku.tenant')
  and oauth_tokens.id = @token_id
for update of oauth_grants;

-- name: RevokeGrant :exec
with revoked_tokens as (
  update oauth_tokens
  set revoked_at = @revoked_at
  where tenant = current_setting('tadoku.tenant')
    and grant_id = @grant_id
    and revoked_at is null
)
update oauth_grants
set state = 'revoked',
  revoked_at = @revoked_at
where oauth_grants.tenant = current_setting('tadoku.tenant')
  and oauth_grants.id = @grant_id;

-- name: FindLiveAccessToken :one
select
  oauth_tokens.id,
  oauth_grants.id as grant_id,
  oauth_grants.user_id,
  oauth_grants.app_id,
  oauth_tokens.scopes,
  oauth_grants.scopes as grant_scopes,
  oauth_apps.scopes as app_scopes,
  (oauth_apps.status = 'suspended')::boolean as suspended
from oauth_tokens
join oauth_grants
  on oauth_grants.tenant = oauth_tokens.tenant
  and oauth_grants.id = oauth_tokens.grant_id
join oauth_apps
  on oauth_apps.tenant = oauth_grants.tenant
  and oauth_apps.id = oauth_grants.app_id
where oauth_tokens.tenant = current_setting('tadoku.tenant')
  and oauth_tokens.token_hash = @token_hash
  and oauth_tokens.kind = 'access'
  and oauth_tokens.revoked_at is null
  and oauth_tokens.expires_at > @now
  and oauth_grants.state = 'active'
  and oauth_apps.status in ('needs_review', 'approved', 'suspended');

-- name: PurgeExpiredTokens :exec
with newest_refresh as (
  select distinct on (grant_id, lineage_id) token_hash
  from oauth_tokens
  where tenant = current_setting('tadoku.tenant')
    and kind = 'refresh'
  order by grant_id, lineage_id, created_at desc, id desc
)
delete from oauth_tokens as expired
where expired.tenant = current_setting('tadoku.tenant')
  and expired.token_hash in (
    select old.token_hash
    from oauth_tokens as old
    where old.tenant = current_setting('tadoku.tenant')
      and old.expires_at < @cutoff
      and old.token_hash not in (select token_hash from newest_refresh)
    order by old.expires_at
    limit 100
    for update skip locked
  );

-- name: PurgeExpiredAuthorizationCodes :exec
delete from oauth_authorization_codes as expired
where expired.tenant = current_setting('tadoku.tenant')
  and expired.code_hash in (
    select old.code_hash
    from oauth_authorization_codes as old
    where old.tenant = current_setting('tadoku.tenant')
      and old.expires_at < @cutoff
    order by old.expires_at
    limit 100
    for update skip locked
  );

-- name: PurgeExpiredDeviceCodes :exec
delete from oauth_device_codes as expired
where expired.tenant = current_setting('tadoku.tenant')
  and expired.device_code_hash in (
    select old.device_code_hash
    from oauth_device_codes as old
    where old.tenant = current_setting('tadoku.tenant')
      and old.expires_at < @cutoff
    order by old.expires_at
    limit 100
    for update skip locked
  );
