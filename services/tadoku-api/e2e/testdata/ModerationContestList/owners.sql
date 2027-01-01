update contests
set owner_user_id = '44444444-4444-4444-8444-444444444444', owner_user_display_name = 'User Two'
where id = 'f0000000-0000-4000-8000-000000000001';

-- The recorded organizer of an official contest is not a platform administrator.
insert into contests (id, owner_user_id, owner_user_display_name, private, contest_start, contest_end,
  registration_end, title, language_code_allow_list, activity_type_id_allow_list, official)
values ('f0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'Reader One', false,
  '2026-09-01', '2026-09-30', '2026-09-20', 'Official', '{eng,jpn}', '{1}', true);
