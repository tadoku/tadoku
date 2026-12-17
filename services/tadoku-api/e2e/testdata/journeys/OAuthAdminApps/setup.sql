-- The users and accounts rows match the account cast, which runs after this file, so the app can reference its owner.
-- Reader One owns Shiori, which waits for review.
insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Reader One', '2025-01-01 00:00:00Z', '2025-01-01 00:00:00Z'),
  ('22222222-2222-4222-8222-222222222222', 'Admin One', '2026-09-12 12:00:00Z', '2026-09-12 12:00:00Z');

insert into accounts (user_id, email, email_normalized, password_hash, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'reader@example.test', 'reader@example.test', 'unused',
   '2025-01-01 00:00:00Z', '2025-01-01 00:00:00Z'),
  ('22222222-2222-4222-8222-222222222222', 'admin@example.test', 'admin@example.test', 'unused',
   '2026-09-12 12:00:00Z', '2026-09-12 12:00:00Z');

insert into oauth_apps (id, owner_user_id, name, client_id, scopes, status, created_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'Shiori', 'tdk_app_shiori',
   '{logs:write,profile:read}', 'needs_review', '2026-08-30 00:00:00Z');
