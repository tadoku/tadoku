-- Records each session-creating sign-in for the admin Sign-ins tab. Rows are
-- written in the same statement that creates the session, kept for 90 days and
-- removed with their account or tenant.
begin;

set local lock_timeout = '5s';

select set_config('search_path', format('%I, pg_temp', current_schema()), true);

create table sign_ins (
  tenant text not null default current_setting('tadoku.tenant'),
  id uuid not null default uuid_generate_v4(),
  user_id uuid not null,
  signed_in_at timestamptz not null,
  method text not null,
  browser text not null,
  browser_major_version int,
  os text not null,
  ip_address inet,
  user_agent text,

  primary key (tenant, user_id, signed_in_at, id),
  constraint sign_ins_method_valid check (method in ('password', 'registration', 'recovery_link')),
  constraint sign_ins_browser_valid check (
    browser in ('chrome', 'edge', 'firefox', 'safari', 'opera', 'samsung_internet', 'other')
  ),
  constraint sign_ins_os_valid check (os in ('windows', 'macos', 'ios', 'android', 'chromeos', 'linux', 'other')),
  constraint sign_ins_user_agent_length check (octet_length(user_agent) <= 512)
);

alter table sign_ins
  add constraint sign_ins_tenant_fkey foreign key (tenant)
    references tenants (key) on delete cascade not valid;

alter table sign_ins validate constraint sign_ins_tenant_fkey;

alter table sign_ins
  add constraint sign_ins_account_fkey foreign key (tenant, user_id)
    references accounts (tenant, user_id) on delete cascade not valid;

alter table sign_ins validate constraint sign_ins_account_fkey;

alter table sign_ins enable row level security;

create policy tenant_isolation on sign_ins
  using (tenant = current_setting('tadoku.tenant'))
  with check (tenant = current_setting('tadoku.tenant'));

commit;
