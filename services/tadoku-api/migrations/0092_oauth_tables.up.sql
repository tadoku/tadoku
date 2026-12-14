-- Adds the OAuth authorization server's tables: apps, the grants users give
-- them, the tokens and codes issued under a grant, and device codes. Codes,
-- tokens and client secrets store only the hex SHA-256 of the raw value. Every
-- row goes with its tenant and its account: deleting an app's owner deletes
-- the app, and deleting an app or a grant deletes everything issued under it.
--
-- A grant is unique per user and app. Consent after a revocation deletes the
-- revoked grant and inserts a new one, so a code or token issued before the
-- revocation never belongs to a live grant.
--
-- A token's lineage_id groups the access and refresh tokens that one code or
-- device code started and every pair rotated from them; a replayed code or a
-- reused refresh token revokes its lineage or grant through it. A refresh
-- token's used_at is its first use, which starts its 30 s grace window.
begin;

set local lock_timeout = '5s';

create table oauth_apps (
  tenant text not null default current_setting('tadoku.tenant') references tenants (key) on delete cascade,
  id uuid not null default uuid_generate_v4(),
  owner_user_id uuid not null,
  name text not null,
  client_id text not null,
  client_secret_hash text,
  scopes text[] not null,
  redirect_uris text[] not null default '{}',
  status text not null default 'needs_review',
  approved_at timestamptz,
  status_reason text,
  status_changed_at timestamptz,
  created_at timestamptz not null default now(),

  primary key (tenant, owner_user_id, id),
  unique (tenant, id),
  unique (tenant, client_id),
  foreign key (tenant, owner_user_id) references accounts (tenant, user_id) on delete cascade,
  constraint oauth_apps_name_length check (char_length(name) between 3 and 40),
  constraint oauth_apps_client_secret_hash_valid check (client_secret_hash ~ '^[0-9a-f]{64}$'),
  constraint oauth_apps_status_valid check (status in ('needs_review', 'approved', 'suspended', 'rejected')),
  constraint oauth_apps_status_fields check (
    (status <> 'approved' or approved_at is not null)
    and (status <> 'needs_review' or approved_at is null)
    and (status in ('suspended', 'rejected')) = (status_reason is not null)
    and (status in ('suspended', 'rejected')) = (status_changed_at is not null)
  )
);

create table oauth_grants (
  tenant text not null default current_setting('tadoku.tenant') references tenants (key) on delete cascade,
  id uuid not null default uuid_generate_v4(),
  user_id uuid not null,
  app_id uuid not null,
  scopes text[] not null,
  state text not null default 'active',
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,

  primary key (tenant, id),
  unique (tenant, user_id, app_id),
  unique (tenant, app_id, id),
  foreign key (tenant, user_id) references accounts (tenant, user_id) on delete cascade,
  foreign key (tenant, app_id) references oauth_apps (tenant, id) on delete cascade,
  constraint oauth_grants_state_valid check (state in ('active', 'revoked')),
  constraint oauth_grants_state_fields check ((state = 'revoked') = (revoked_at is not null))
);

create table oauth_tokens (
  tenant text not null default current_setting('tadoku.tenant') references tenants (key) on delete cascade,
  id uuid not null default uuid_generate_v4(),
  grant_id uuid not null,
  lineage_id uuid not null,
  kind text not null,
  token_hash text not null,
  scopes text[] not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,

  primary key (tenant, grant_id, lineage_id, id),
  unique (tenant, token_hash),
  foreign key (tenant, grant_id) references oauth_grants (tenant, id) on delete cascade,
  constraint oauth_tokens_kind_valid check (kind in ('access', 'refresh')),
  constraint oauth_tokens_token_hash_valid check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint oauth_tokens_used_refresh_only check (kind = 'refresh' or used_at is null)
);

create table oauth_authorization_codes (
  tenant text not null default current_setting('tadoku.tenant') references tenants (key) on delete cascade,
  code_hash text not null,
  grant_id uuid not null,
  redirect_uri text not null,
  code_challenge text not null,
  scopes text[] not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  lineage_id uuid,

  primary key (tenant, code_hash),
  foreign key (tenant, grant_id) references oauth_grants (tenant, id) on delete cascade,
  constraint oauth_authorization_codes_code_hash_valid check (code_hash ~ '^[0-9a-f]{64}$'),
  constraint oauth_authorization_codes_code_challenge_s256 check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  constraint oauth_authorization_codes_used_fields check ((used_at is null) = (lineage_id is null))
);

-- A device code is pending until the user approves or denies it on the device
-- page. Approval links the grant the consent created; redeeming it at the
-- token endpoint ends it.
create table oauth_device_codes (
  tenant text not null default current_setting('tadoku.tenant') references tenants (key) on delete cascade,
  device_code_hash text not null,
  user_code text not null,
  app_id uuid not null,
  scopes text[] not null,
  status text not null default 'pending',
  grant_id uuid,
  interval_seconds integer not null default 5,
  last_polled_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,

  primary key (tenant, device_code_hash),
  unique (tenant, user_code),
  foreign key (tenant, app_id) references oauth_apps (tenant, id) on delete cascade,
  foreign key (tenant, app_id, grant_id) references oauth_grants (tenant, app_id, id) on delete cascade,
  constraint oauth_device_codes_device_code_hash_valid check (device_code_hash ~ '^[0-9a-f]{64}$'),
  constraint oauth_device_codes_user_code_valid check (user_code ~ '^[BCDFGHJKLMNPQRSTVWXYZ]{8}$'),
  constraint oauth_device_codes_status_valid check (status in ('pending', 'approved', 'denied', 'redeemed')),
  constraint oauth_device_codes_status_fields check ((status in ('approved', 'redeemed')) = (grant_id is not null)),
  constraint oauth_device_codes_interval_positive check (interval_seconds > 0)
);

alter table oauth_apps enable row level security;
alter table oauth_grants enable row level security;
alter table oauth_tokens enable row level security;
alter table oauth_authorization_codes enable row level security;
alter table oauth_device_codes enable row level security;

create policy tenant_isolation on oauth_apps
  using (tenant = current_setting('tadoku.tenant'))
  with check (tenant = current_setting('tadoku.tenant'));

create policy tenant_isolation on oauth_grants
  using (tenant = current_setting('tadoku.tenant'))
  with check (tenant = current_setting('tadoku.tenant'));

create policy tenant_isolation on oauth_tokens
  using (tenant = current_setting('tadoku.tenant'))
  with check (tenant = current_setting('tadoku.tenant'));

create policy tenant_isolation on oauth_authorization_codes
  using (tenant = current_setting('tadoku.tenant'))
  with check (tenant = current_setting('tadoku.tenant'));

create policy tenant_isolation on oauth_device_codes
  using (tenant = current_setting('tadoku.tenant'))
  with check (tenant = current_setting('tadoku.tenant'));

commit;
