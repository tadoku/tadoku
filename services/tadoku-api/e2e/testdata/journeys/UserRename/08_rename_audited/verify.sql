select user_id::text as actor_id,
       action,
       target_user_id::text as target_user_id,
       metadata ->> 'old_display_name' as old_display_name,
       metadata ->> 'new_display_name' as new_display_name,
       description,
       to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at
from moderation_audit_log
order by created_at, action;
