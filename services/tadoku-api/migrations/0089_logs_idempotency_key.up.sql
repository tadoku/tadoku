-- Adds the idempotency key of the create request that made a log and the
-- SHA-256 fingerprint of that request, so a repeated create can be answered
-- with the log it already made. Both stay null for a log created without a key.
-- The check is validated in migration 0090, outside this table lock.
begin;

set local lock_timeout = '5s';

alter table logs
  add column idempotency_key uuid,
  add column idempotency_fingerprint bytea,
  add constraint logs_idempotency_key_has_fingerprint
  check (
    (idempotency_key is null and idempotency_fingerprint is null)
    or (
      idempotency_key is not null
      and idempotency_fingerprint is not null
      and octet_length(idempotency_fingerprint) = 32
    )
  )
  not valid;

commit;
