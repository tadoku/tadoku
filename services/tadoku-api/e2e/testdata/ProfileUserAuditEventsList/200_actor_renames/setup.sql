-- A rename whose names are kept, and one whose names left the log when the renamed user's deletion completed.
insert into moderation_audit_log (id, user_id, target_user_id, action, metadata, description, created_at) values
  ('a0000000-0000-4000-8000-000000000101', '22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'rename_user', '{"old_display_name": "Reader Uno", "new_display_name": "Reader One", "target_user_id": "11111111-1111-4111-8111-111111111111"}', 'Inappropriate name', '2026-09-10 08:00:00'),
  ('a0000000-0000-4000-8000-000000000102', '22222222-2222-4222-8222-222222222222', '44444444-4444-4444-8444-444444444444', 'rename_user', '{"target_user_id": "44444444-4444-4444-8444-444444444444"}', '', '2026-09-11 08:00:00');
