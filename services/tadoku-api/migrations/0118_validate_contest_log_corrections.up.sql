-- Scan existing rows after releasing the exclusive lock from 0117.
begin;

set local lock_timeout = '5s';

alter table contest_logs validate constraint contest_logs_correction_has_timestamp;

commit;
