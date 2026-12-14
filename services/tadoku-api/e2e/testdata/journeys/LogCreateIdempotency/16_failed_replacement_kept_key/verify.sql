select
  (select count(*) from jobs) as jobs,
  (select encode(idempotency_fingerprint, 'hex') from logs
    where user_id = '11111111-1111-4111-8111-111111111111'
      and deleted_at is null
      and idempotency_key = 'a1a1a1a1-a1a1-4a1a-8a1a-000000000001') as request_fingerprint
order by 1;
