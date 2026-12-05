-- Backfills moderation_audit_log.target_user_id on rows written before the
-- application set it. The four moderation actions copy their metadata
-- target_user_id when it is a UUID. detach_log takes the owner of the log its
-- metadata names while that log still exists. read_email rows stay NULL: their
-- emails predate emails.recipient_user_id, and retention removes them within
-- days. Other rows stay NULL. Only NULL rows are updated, so a rerun changes
-- nothing.
-- Run it as the owner of moderation_audit_log and logs: their tenant_isolation
-- policies accept only tadoku.tenant, so a role they restrict would update one
-- tenant or fail. tadoku.all_tenants declares the all-tenant scope.
begin;

set local lock_timeout = '5s';
select set_config('tadoku.all_tenants', 'on', true);

update moderation_audit_log
set target_user_id = (metadata ->> 'target_user_id')::uuid
where target_user_id is null
  and action in ('ban_user', 'unban_user', 'request_account_deletion', 'complete_account_deletion')
  and metadata ->> 'target_user_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

update moderation_audit_log as audit
set target_user_id = logs.user_id
from logs
where audit.target_user_id is null
  and audit.action = 'detach_log'
  and logs.tenant = audit.tenant
  and logs.id = case
    when audit.metadata ->> 'log_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (audit.metadata ->> 'log_id')::uuid
  end;

commit;
