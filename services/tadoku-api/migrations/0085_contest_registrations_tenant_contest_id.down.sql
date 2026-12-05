-- Run outside a transaction so writes can continue while the index drops.
-- If the drop is interrupted, inspect pg_indexes for 'contest_registrations_tenant_contest_id'.
-- To repair, rerun drop index concurrently if exists contest_registrations_tenant_contest_id;
drop index concurrently contest_registrations_tenant_contest_id;
