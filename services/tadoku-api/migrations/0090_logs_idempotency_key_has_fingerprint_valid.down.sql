-- Returns the check to the unvalidated state migration 0089 leaves it in.
begin;

set local lock_timeout = '5s';

alter table logs drop constraint logs_idempotency_key_has_fingerprint;
alter table logs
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
