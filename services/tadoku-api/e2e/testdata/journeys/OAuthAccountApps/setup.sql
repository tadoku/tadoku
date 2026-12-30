-- The users and accounts rows match the account cast, which runs after this file, so the app, grant and session can
-- reference them. Admin One owns the approved app Shiori, which Reader One connected.
insert into users (id, display_name, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'Reader One', '2025-01-01 00:00:00Z', '2025-01-01 00:00:00Z'),
  ('22222222-2222-4222-8222-222222222222', 'Admin One', '2026-09-12 12:00:00Z', '2026-09-12 12:00:00Z');

insert into accounts (user_id, email, email_normalized, password_hash, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'reader@example.test', 'reader@example.test', 'unused',
   '2025-01-01 00:00:00Z', '2025-01-01 00:00:00Z'),
  ('22222222-2222-4222-8222-222222222222', 'admin@example.test', 'admin@example.test', 'unused',
   '2026-09-12 12:00:00Z', '2026-09-12 12:00:00Z');

-- Test safety: a synthetic session token. Reader One's cookie is UlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlI.
insert into sessions (token_hash, user_id, authenticated_at, expires_at, created_at) values
  ('4458ef18ed1e6d9b4aca3df642ae4e4a2ccac196ff001e453b60c5cf2859c519', '11111111-1111-4111-8111-111111111111',
   '2026-09-12 11:30:00Z', '2026-10-12 11:30:00Z', '2026-09-12 11:30:00Z');

insert into oauth_apps (id, owner_user_id, name, client_id, scopes, status, approved_at, created_at, published) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 'Shiori', 'tdk_app_shiori',
   '{logs:write,profile:read}', 'approved', '2026-09-01 00:00:00Z', '2026-08-30 00:00:00Z', true);

insert into oauth_grants (id, user_id, app_id, scopes, created_at, last_used_at) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{logs:write,profile:read}', '2026-09-02 00:00:00Z',
   '2026-09-10 08:00:00Z');

insert into oauth_device_codes (device_code_hash, user_code, app_id, scopes, expires_at) values
  (repeat('a', 64), 'BCDFGHJL', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{profile:read}', '2026-09-12 12:10:00Z'),
  (repeat('b', 64), 'BCDFGHJM', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{logs:write}', '2026-09-12 12:10:00Z');
