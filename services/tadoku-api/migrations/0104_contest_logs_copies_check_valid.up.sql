-- Validates the check from migration 0103 in its own transaction, so the scan
-- holds only a lock that lets reads and writes continue.
begin;

set local lock_timeout = '5s';

alter table contest_logs validate constraint contest_logs_copies_not_null_check;

commit;
