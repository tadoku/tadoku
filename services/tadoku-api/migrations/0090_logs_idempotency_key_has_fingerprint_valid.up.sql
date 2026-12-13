-- Validates the check from migration 0089 in its own transaction, so the scan
-- holds only a lock that lets reads and writes continue. Every existing row
-- has neither column set, so validation cannot fail.
begin;

set local lock_timeout = '5s';

alter table logs validate constraint logs_idempotency_key_has_fingerprint;

commit;
