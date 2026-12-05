begin;

set local lock_timeout = '5s';

create table email_contents (
  tenant text not null default current_setting('tadoku.tenant'),
  email_id uuid not null,
  subject text not null,
  text text not null,
  html text,
  created_at timestamptz not null default now(),

  primary key (tenant, email_id),
  constraint email_contents_not_empty check (
    length(subject) > 0
    and length(text) > 0
    and (html is null or length(html) > 0)
  )
);

alter table email_contents
  add constraint email_contents_tenant_fkey foreign key (tenant)
    references tenants (key) on delete cascade not valid,
  add constraint email_contents_email_fkey foreign key (tenant, email_id)
    references emails (tenant, id) on delete cascade not valid;

alter table email_contents validate constraint email_contents_tenant_fkey;
alter table email_contents validate constraint email_contents_email_fkey;

alter table email_contents enable row level security;

create policy tenant_isolation on email_contents
  using (tenant = current_setting('tadoku.tenant'))
  with check (tenant = current_setting('tadoku.tenant'));

alter table emails
  alter column subject set default '',
  alter column body set default '';

commit;
