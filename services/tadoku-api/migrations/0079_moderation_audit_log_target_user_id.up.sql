-- Adds the user an audit event is about. Nullable without a default, so the
-- change is metadata-only and deployed inserts, which name their columns,
-- leave it null.
begin;

set local lock_timeout = '5s';

alter table moderation_audit_log add column target_user_id uuid;

commit;
