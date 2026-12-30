begin;

set local lock_timeout = '5s';

alter table logs validate constraint logs_has_tracking_data;
alter table contest_logs validate constraint contest_logs_has_tracking_data;

commit;
