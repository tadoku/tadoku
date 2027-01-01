begin;

set local lock_timeout = '5s';

alter table contest_logs
  drop column log_created_at;

commit;
