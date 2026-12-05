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

-- name: ListDeletionEvents :many
select user_id, action, metadata, description, created_at
from moderation_audit_log
where action in ('request_account_deletion', 'complete_account_deletion')
  and metadata->>'target_user_id' = sqlc.arg('target_user_id')::text
order by created_at, id;
