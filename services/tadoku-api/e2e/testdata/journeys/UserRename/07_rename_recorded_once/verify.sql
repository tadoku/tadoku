select users.display_name,
       to_char(users.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as updated_at,
       (
         select json_agg(json_build_object(
           'actor_id', audit.user_id,
           'target_user_id', audit.target_user_id,
           'metadata', audit.metadata,
           'description', audit.description,
           'created_at', to_char(audit.created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
         ))
         from moderation_audit_log as audit
         where audit.action = 'rename_user'
       ) as renames
from users
where users.id = '11111111-1111-4111-8111-111111111111';
