-- contest_logs has no primary key. Logical replication to the homelab copy needs a key that identifies the
-- row in each update and delete, and Postgres rejects both on a published table that has none. This names
-- the existing unique index as that key. It only changes the catalog.
begin;

set local lock_timeout = '5s';

alter table contest_logs
  replica identity using index contest_logs_tenant_contest_id_log_id;

commit;
