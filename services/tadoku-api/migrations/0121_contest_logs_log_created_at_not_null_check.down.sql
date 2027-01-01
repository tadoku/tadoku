begin;

set local lock_timeout = '5s';

alter table contest_logs drop constraint contest_logs_log_created_at_not_null_check;

commit;
