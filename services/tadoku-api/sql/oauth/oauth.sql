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
set scopes = @scopes::text[]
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
