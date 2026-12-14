-- Validates the foreign key from migration 0093 in its own transaction, so the
-- scan holds only a lock that lets reads and writes continue. Every existing
-- log has no app, so validation cannot fail.
begin;

set local lock_timeout = '5s';

alter table logs validate constraint logs_app_fkey;

commit;
