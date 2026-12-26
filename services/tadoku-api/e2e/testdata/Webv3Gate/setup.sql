insert into tenants (key, kind)
select 'tadoku/webv3-gate-' || lpad(i::text, 8, '0'), 'test' from generate_series(1, 7) i
on conflict (key) do nothing;

-- Slot seven and the production fixture have work that this worker must never claim.
insert into jobs (tenant, task_type, payload)
select key, 'leaderboard.invalidate_official.v1', '{"year":2026}'
from tenants where key like 'tadoku/webv3-gate-%' or key = 'tadoku/prod';
