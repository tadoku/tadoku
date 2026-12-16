-- Validates migration 0096's foreign key from contest_logs to logs in its own
-- transaction, so the scan holds only locks that let reads and writes
-- continue. Production had no orphan rows when migration 0096 added the key
-- not valid, and the key has rejected new ones since.
begin;

set local lock_timeout = '5s';

alter table contest_logs validate constraint contest_logs_log_fkey;

commit;
