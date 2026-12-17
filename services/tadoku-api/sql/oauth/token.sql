-- name: FindClient :one
select id, owner_user_id, status, scopes, client_secret_hash
from oauth_apps
where tenant = current_setting('tadoku.tenant')
  and client_id = @client_id;

-- name: FindAuthorizationCode :one
select grant_id, redirect_uri, code_challenge, scopes, expires_at, used_at, lineage_id
from oauth_authorization_codes
where tenant = current_setting('tadoku.tenant')
  and code_hash = @code_hash;

-- name: LockGrantByID :one
select oauth_grants.app_id,
  oauth_grants.user_id,
  oauth_grants.state,
  oauth_grants.scopes,
  oauth_apps.status,
  oauth_apps.scopes as app_scopes
from oauth_grants
join oauth_apps
  on oauth_apps.tenant = oauth_grants.tenant
  and oauth_apps.id = oauth_grants.app_id
where oauth_grants.tenant = current_setting('tadoku.tenant')
  and oauth_grants.id = @id
for update of oauth_grants;

-- name: UseAuthorizationCode :exec
update oauth_authorization_codes
set used_at = @used_at,
  lineage_id = @lineage_id
where tenant = current_setting('tadoku.tenant')
  and code_hash = @code_hash;

-- name: RevokeLineage :exec
update oauth_tokens
set revoked_at = @revoked_at
where tenant = current_setting('tadoku.tenant')
  and grant_id = @grant_id
  and lineage_id = @lineage_id
  and (sqlc.narg(keep_id)::uuid is null or id <> sqlc.narg(keep_id)::uuid)
  and revoked_at is null;

-- name: InsertToken :exec
insert into oauth_tokens (id, grant_id, lineage_id, kind, token_hash, scopes, created_at, expires_at)
values (@id, @grant_id, @lineage_id, @kind, @token_hash, @scopes::text[], @created_at, @expires_at);

-- name: FindToken :one
select id, grant_id, lineage_id, kind, scopes, expires_at, used_at, revoked_at
from oauth_tokens
where tenant = current_setting('tadoku.tenant')
  and token_hash = @token_hash;

-- name: UseRefreshToken :exec
update oauth_tokens
set used_at = coalesce(used_at, @used_at)
where tenant = current_setting('tadoku.tenant')
  and grant_id = @grant_id
  and id = @id;
