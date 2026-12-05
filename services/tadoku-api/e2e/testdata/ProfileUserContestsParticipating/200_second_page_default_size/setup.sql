insert into users (id, display_name, created_at, updated_at) values
  ('99999999-9999-4999-8999-999999999999', 'Owner', '2026-01-01', '2026-01-01');

insert into contests (
  id, owner_user_id, owner_user_display_name, "private", contest_start, contest_end,
  registration_end, title, language_code_allow_list, activity_type_id_allow_list, official, created_at, updated_at
)
select
  ('f0000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
  '99999999-9999-4999-8999-999999999999',
  'stale',
  false,
  date '2026-01-01' + i,
  date '2026-01-01' + i + 7,
  date '2026-01-01' + i + 7,
  'Round ' || i,
  null,
  '{1}',
  false,
  '2026-01-01',
  '2026-01-01'
from generate_series(1, 21) as i;

insert into contest_registrations (id, contest_id, user_id, language_codes, created_at, updated_at)
select
  ('e0000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
  ('f0000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
  '11111111-1111-4111-8111-111111111111',
  '{jpn}',
  '2026-01-01',
  '2026-01-01'
from generate_series(1, 21) as i;
