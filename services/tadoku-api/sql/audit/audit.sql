-- name: CreateAudit :exec
insert into moderation_audit_log (
  user_id,
  target_user_id,
  action,
  metadata,
  description,
  created_at
) values (
  sqlc.arg(actor_id)::uuid,
  sqlc.narg(target_user_id)::uuid,
  sqlc.arg(action),
  sqlc.arg(metadata)::jsonb,
  sqlc.arg(description)::text,
  sqlc.arg(recorded_at)::timestamp
);

-- name: ListUserAuditEvents :many
with visible as (
  select
    moderation_audit_log.id,
    moderation_audit_log.user_id,
    moderation_audit_log.action,
    moderation_audit_log.target_user_id as subject_id,
    moderation_audit_log.description,
    moderation_audit_log.metadata ->> 'old_display_name' as old_display_name,
    moderation_audit_log.metadata ->> 'new_display_name' as new_display_name,
    moderation_audit_log.created_at
  from moderation_audit_log
  where moderation_audit_log.target_user_id = sqlc.arg(user_id)::uuid
    and (
      moderation_audit_log.action in (
        'ban_user',
        'unban_user',
        'request_account_deletion',
        'detach_log',
        'read_email',
        'rename_user'
      )
      or (sqlc.arg(include_log_corrections)::boolean and moderation_audit_log.action = 'correct_log')
    )
    and not (moderation_audit_log.action = 'read_email' and moderation_audit_log.metadata ? 'access_token_id')

  union all

  select
    moderation_audit_log.id,
    moderation_audit_log.user_id,
    moderation_audit_log.action,
    moderation_audit_log.target_user_id as subject_id,
    moderation_audit_log.description,
    moderation_audit_log.metadata ->> 'old_display_name' as old_display_name,
    moderation_audit_log.metadata ->> 'new_display_name' as new_display_name,
    moderation_audit_log.created_at
  from moderation_audit_log
  where moderation_audit_log.user_id = sqlc.arg(user_id)::uuid
    and moderation_audit_log.target_user_id is distinct from sqlc.arg(user_id)::uuid
    and (
      moderation_audit_log.action in (
        'ban_user',
        'unban_user',
        'request_account_deletion',
        'detach_log',
        'read_email',
        'rename_user'
      )
      or (sqlc.arg(include_log_corrections)::boolean and moderation_audit_log.action = 'correct_log')
    )
    and not (moderation_audit_log.action = 'read_email' and moderation_audit_log.metadata ? 'access_token_id')
), selected as (
  select
    visible.id,
    visible.user_id,
    visible.action,
    visible.subject_id,
    visible.description,
    visible.old_display_name,
    visible.new_display_name,
    visible.created_at
  from visible
  where
    sqlc.arg(category)::text = 'all'
    or (sqlc.arg(category)::text = 'bans' and visible.action in ('ban_user', 'unban_user'))
    or (sqlc.arg(category)::text = 'deletion' and visible.action = 'request_account_deletion')
), page as (
  select
    selected.id,
    selected.user_id as actor_id,
    (
      case
        when actors.deleted_at is null then actors.display_name
      end
    )::text as actor_display_name,
    selected.action,
    selected.subject_id,
    (
      case
        when subjects.deleted_at is null then subjects.display_name
      end
    )::text as subject_display_name,
    nullif(selected.description, '')::text as reason,
    selected.old_display_name::text as old_display_name,
    selected.new_display_name::text as new_display_name,
    selected.created_at
  from selected
  left join users as actors on actors.id = selected.user_id
  left join users as subjects on subjects.id = selected.subject_id
  order by selected.created_at desc, selected.id desc
  limit sqlc.arg('page_size')
  offset sqlc.arg('start_from')
), total as (
  select
    (select count(*) from selected) as total_size,
    count(*) as all_count,
    count(*) filter (where visible.action in ('ban_user', 'unban_user')) as bans_count,
    count(*) filter (where visible.action = 'request_account_deletion') as deletion_count
  from visible
)
select
  page.id,
  page.actor_id,
  page.actor_display_name,
  page.action,
  page.subject_id,
  page.subject_display_name,
  page.reason,
  page.old_display_name,
  page.new_display_name,
  page.created_at,
  total.total_size,
  total.all_count,
  total.bans_count,
  total.deletion_count
from total
left join page on true
order by page.created_at desc, page.id desc;

-- name: ListDeletionEvents :many
select user_id, action, metadata, description, created_at
from moderation_audit_log
where action in ('request_account_deletion', 'complete_account_deletion')
  and target_user_id = sqlc.arg('target_user_id')::uuid
order by created_at, id;

-- name: ForgetRenamedDisplayNames :exec
update moderation_audit_log
set metadata = metadata - 'old_display_name' - 'new_display_name'
where target_user_id = sqlc.arg('target_user_id')::uuid
  and action = 'rename_user';

-- name: ListAppAuditEvents :many
select
  moderation_audit_log.id,
  moderation_audit_log.user_id as actor_id,
  coalesce(
    case
      when actors.deleted_at is null then actors.display_name
    end,
    ''
  )::text as actor_display_name,
  moderation_audit_log.action,
  coalesce(moderation_audit_log.description, '')::text as reason,
  moderation_audit_log.created_at
from moderation_audit_log
left join users as actors on actors.id = moderation_audit_log.user_id
where moderation_audit_log.metadata ->> 'app_id' = sqlc.arg(app_id)::uuid::text
  and moderation_audit_log.action = any(sqlc.arg(actions)::text[])
order by moderation_audit_log.created_at desc, moderation_audit_log.id desc;

-- name: ListContestAuditEvents :many
with selected as (
  select
    id, user_id, target_user_id, action, created_at, description,
    metadata ->> 'log_id' as log_id,
    (
      case
        when action = 'update_registration' then metadata
      end
    )::jsonb as registration,
    (
      case
        when action = 'correct_log' then metadata
      end
    )::jsonb as correction
  from moderation_audit_log
  where (
      action = 'detach_log'
      or (sqlc.arg(include_registration_updates)::boolean and action = 'update_registration')
      or (sqlc.arg(include_log_corrections)::boolean and action = 'correct_log')
    )
    and metadata ->> 'contest_id' = sqlc.arg(contest_id)::uuid::text
    and (sqlc.narg(subject_id)::uuid is null or target_user_id = sqlc.narg(subject_id))
), page as (
  select
    selected.id,
    selected.user_id as actor_id,
    actors.display_name as actor_display_name,
    selected.target_user_id as subject_id,
    subjects.display_name as subject_display_name,
    selected.action,
    selected.created_at,
    selected.registration,
    selected.correction,
    nullif(selected.description, '')::text as reason,
    (
      case
        when pg_input_is_valid(selected.log_id, 'uuid') then selected.log_id::uuid
      end
    )::uuid as log_id
  from selected
  left join users as actors
    on actors.id = selected.user_id
    and actors.deleted_at is null
  left join users as subjects
    on subjects.id = selected.target_user_id
    and subjects.deleted_at is null
  order by selected.created_at desc, selected.id desc
  limit sqlc.arg(page_size)
  offset sqlc.arg(start_from)
)
select page.*, total.total_size
from (select count(*) as total_size from selected) as total
left join page on true
order by page.created_at desc, page.id desc;
