begin;

set local lock_timeout = '5s';

alter table contest_logs
  replica identity default;

commit;
