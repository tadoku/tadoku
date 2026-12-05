-- 22 logs, newest first: logs 22 and 15 are deleted, so the first page of 20 shows both deleted logs in place.
insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Stored Reader', '2026-01-01', '2026-01-01');

insert into logs (
  id, user_id, language_code, log_activity_id, amount, modifier, duration_seconds, eligible_official_leaderboard,
  created_at, updated_at, deleted_at
)
select
  ('aaaaaaaa-aaaa-4aaa-8aaa-' || lpad(n::text, 12, '0'))::uuid,
  '11111111-1111-4111-8111-111111111111',
  'jpn',
  1,
  n,
  1,
  60,
  false,
  '2026-09-01'::timestamp + n * interval '1 hour',
  '2026-09-01'::timestamp + n * interval '1 hour',
  case
    when n in (15, 22) then '2026-09-05'::timestamp
  end
from generate_series(1, 22) as n;
