begin;

set local lock_timeout = '5s';

alter table logs
  drop column idempotency_key,
  drop column idempotency_fingerprint;

commit;
