-- name: InsertDeviceCode :execrows
insert into oauth_device_codes (device_code_hash, user_code, app_id, scopes, expires_at)
values (@device_code_hash, @user_code, @app_id, @scopes::text[], @expires_at)
on conflict (tenant, user_code) do nothing;

-- name: FindDeviceCode :one
select oauth_apps.client_id,
  oauth_device_codes.status,
  oauth_device_codes.scopes,
  oauth_device_codes.expires_at
from oauth_device_codes
join oauth_apps
  on oauth_apps.tenant = oauth_device_codes.tenant
  and oauth_apps.id = oauth_device_codes.app_id
where oauth_device_codes.tenant = current_setting('tadoku.tenant')
  and oauth_device_codes.user_code = @user_code;

-- name: LockDeviceCodeByUserCode :one
select device_code_hash, app_id, status, scopes, expires_at
from oauth_device_codes
where tenant = current_setting('tadoku.tenant')
  and user_code = @user_code
for update;

-- name: FindDeviceGrant :one
select grant_id
from oauth_device_codes
where tenant = current_setting('tadoku.tenant')
  and device_code_hash = @device_code_hash;

-- name: LockDeviceCode :one
select app_id, status, scopes, grant_id, interval_seconds, last_polled_at, expires_at
from oauth_device_codes
where tenant = current_setting('tadoku.tenant')
  and device_code_hash = @device_code_hash
for update;

-- name: PollDeviceCode :exec
update oauth_device_codes
set last_polled_at = @last_polled_at,
  interval_seconds = @interval_seconds
where tenant = current_setting('tadoku.tenant')
  and device_code_hash = @device_code_hash;

-- name: DecideDeviceCode :exec
update oauth_device_codes
set status = @status,
  grant_id = sqlc.narg('grant_id')
where tenant = current_setting('tadoku.tenant')
  and device_code_hash = @device_code_hash;
