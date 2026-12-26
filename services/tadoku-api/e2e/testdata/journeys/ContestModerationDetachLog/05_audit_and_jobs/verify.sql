select 'audit' as kind, user_id::text as actor,
  action || ' on ' || coalesce(target_user_id::text, 'no subject') || ': ' || coalesce(description, 'no reason')
    || ', contest ' || coalesce(metadata->>'contest_id', 'none') || ', log ' || coalesce(metadata->>'log_id', 'none') as value,
  count(*)::text as count
from moderation_audit_log where action='detach_log' group by user_id, action, target_user_id, description, metadata
union all
select task_type, '' as actor, coalesce(payload->>'contest_id', payload->>'year', ''), count(*)::text
from jobs group by task_type, payload
union all
select 'eligible', user_id::text, eligible_official_leaderboard::text, '1' from logs where id='d1000000-0000-4000-8000-000000000001'
order by 1,3;
