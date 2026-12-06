-- Test safety: the case runs at 2026-09-12 12:00:00Z. The deleted user keeps a sign-in from the last 90 days and one
-- past retention; only the first is listed.
insert into sign_ins (id, user_id, signed_in_at, method, browser, browser_major_version, os, ip_address, user_agent)
values
  ('b0000000-0000-4000-8000-000000000041', '44444444-4444-4444-8444-444444444444', '2026-09-10 08:00:00Z', 'password', 'firefox', 146, 'linux', '198.51.100.41', 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0'),
  ('b0000000-0000-4000-8000-000000000042', '44444444-4444-4444-8444-444444444444', '2026-06-14 11:59:59Z', 'password', 'firefox', 146, 'linux', '198.51.100.42', 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0');

delete from accounts where user_id = '44444444-4444-4444-8444-444444444444';
update users set display_name = 'Deleted participant', deletion_locked_at = '2026-09-11 12:00:00', deleted_at = '2026-09-11 12:00:05'
where id = '44444444-4444-4444-8444-444444444444';
