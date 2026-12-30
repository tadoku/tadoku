-- Only log 003 has visible corrected text to clear. Log 006 was already cleared.
update logs
set description = null
where id = 'd0000000-0000-4000-8000-000000000003';

update contest_logs
set corrected_at = '2026-08-29', corrected_description = 'Contest only'
where contest_id = 'f0000000-0000-4000-8000-0000000000a1'
  and log_id = 'd0000000-0000-4000-8000-000000000003';

update logs
set description = 'Profile only'
where id = 'd0000000-0000-4000-8000-000000000006';

update contest_logs
set corrected_at = '2025-12-11'
where log_id = 'd0000000-0000-4000-8000-000000000006';

update users
set deletion_locked_at = '2026-09-12 12:00:00'
where id = '11111111-1111-4111-8111-111111111111';
