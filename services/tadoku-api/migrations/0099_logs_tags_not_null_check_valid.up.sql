-- Validates the check from migration 0098 in its own transaction, so the scan
-- holds only a lock that lets reads and writes continue.
begin;

set local lock_timeout = '5s';

alter table logs validate constraint logs_tags_not_null_check;

commit;
