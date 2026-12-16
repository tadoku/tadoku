-- Returns the foreign key to not valid, as migration 0096 left it. Postgres
-- can't unvalidate a constraint, so it is dropped and added again.
begin;

set local lock_timeout = '5s';

alter table contest_logs drop constraint contest_logs_log_fkey;
alter table contest_logs
  add constraint contest_logs_log_fkey
  foreign key (tenant, log_id) references logs (tenant, id) on delete cascade not valid;

commit;
