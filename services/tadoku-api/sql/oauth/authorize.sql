-- name: FindAuthorizeApp :one
select
  oauth_apps.id,
  oauth_apps.owner_user_id,
  oauth_apps.name,
  oauth_apps.published,
  oauth_apps.status,
  oauth_apps.scopes,
  oauth_apps.redirect_uris,
  (oauth_apps.client_secret_hash is not null)::boolean as has_secret
from oauth_apps
where oauth_apps.tenant = current_setting('tadoku.tenant')
  and oauth_apps.client_id = @client_id;

-- name: LockAuthorizeApp :one
select
  oauth_apps.id,
  oauth_apps.owner_user_id,
  oauth_apps.name,
  oauth_apps.published,
  oauth_apps.status,
  oauth_apps.scopes,
  oauth_apps.redirect_uris,
  (oauth_apps.client_secret_hash is not null)::boolean as has_secret
from oauth_apps
where oauth_apps.tenant = current_setting('tadoku.tenant')
  and oauth_apps.client_id = @client_id
for update;

-- name: FindConsent :one
select
  (
    select oauth_grants.scopes
    from oauth_grants
    where oauth_grants.tenant = current_setting('tadoku.tenant')
      and oauth_grants.app_id = @app_id
      and oauth_grants.user_id = @user_id
      and oauth_grants.state = 'active'
  )::text[] as granted_scopes,
  (
    select count(*)
    from oauth_grants
    where oauth_grants.tenant = current_setting('tadoku.tenant')
      and oauth_grants.app_id = @app_id
      and oauth_grants.user_id <> @user_id
      and oauth_grants.state = 'active'
  ) as other_users;

-- name: InsertAuthorizationCode :exec
insert into oauth_authorization_codes (code_hash, grant_id, redirect_uri, code_challenge, scopes, expires_at)
values (@code_hash, @grant_id, @redirect_uri, @code_challenge, @scopes::text[], @expires_at);
