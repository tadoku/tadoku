-- Reader One's registration is in a running contest. Finished contests retain their participants.
insert into contests (
  id, owner_user_id, owner_user_display_name, private, contest_start, contest_end,
  registration_end, title, language_code_allow_list, activity_type_id_allow_list, official,
  created_at, updated_at
) values (
  'f0000000-0000-4000-8000-0000000000a2', '44444444-4444-4444-8444-444444444444', 'User Two', false,
  '2026-08-25', '2026-09-30', '2026-09-30', 'Running', '{eng}', '{1}', false,
  '2026-08-25', '2026-08-25'
);

insert into contest_registrations (id, contest_id, user_id, language_codes) values
  ('e0000000-0000-4000-8000-0000000000b2', 'f0000000-0000-4000-8000-0000000000a2',
   '11111111-1111-4111-8111-111111111111', '{eng}');

insert into logs (
  id, user_id, language_code, log_activity_id, duration_seconds, computed_score,
  eligible_official_leaderboard, created_at, updated_at
) values (
  'd0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'eng', 1,
  600, 10, true, '2026-09-10', '2026-09-10'
);
