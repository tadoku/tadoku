-- name: Insert :exec
insert into emails (id, template, recipient, subject, body, params, created_at, recipient_user_id)
values ($1, $2, $3, $4, $5, $6, $7, $8);

-- name: Find :one
select e.id, e.tenant, e.template, e.recipient, e.params, e.created_at,
  e.status, e.sent_at, e.provider_message_id, e.error, e.recipient_user_id,
  e.subject as legacy_subject, e.body as legacy_body,
  c.subject, c.text, c.html
from emails as e
left join email_contents as c
  on c.tenant = e.tenant
  and c.email_id = e.id
where e.id = $1;

-- name: List :many
select e.id, e.tenant, e.template, e.recipient, e.params, e.created_at,
  e.status, e.sent_at, e.provider_message_id, e.error, e.recipient_user_id,
  e.subject as legacy_subject, e.body as legacy_body,
  c.subject, c.text, c.html
from emails as e
left join email_contents as c
  on c.tenant = e.tenant
  and c.email_id = e.id
where (sqlc.arg('recipient')::text = '' or e.recipient = sqlc.arg('recipient')::text)
  and (sqlc.arg('template')::text = '' or e.template = sqlc.arg('template')::text)
  and (sqlc.arg('status')::text = '' or e.status = sqlc.arg('status')::text)
  and (sqlc.narg('since')::timestamptz is null or e.created_at >= sqlc.narg('since')::timestamptz)
  and (sqlc.narg('before_time')::timestamptz is null
    or (e.created_at, e.id) < (sqlc.narg('before_time')::timestamptz, sqlc.arg('before_id')::uuid))
order by e.created_at desc, e.id desc
limit sqlc.arg('page_size')::integer;

-- name: InsertContent :exec
insert into email_contents (email_id, subject, text, html)
values ($1, $2, $3, $4)
on conflict (tenant, email_id) do nothing;

-- name: Finish :exec
update emails
set status = $2, sent_at = $3, provider_message_id = $4, error = $5
where id = $1
  and status in ('pending', 'failed');

-- name: Retain :execrows
delete from emails
where created_at < sqlc.arg('now')::timestamptz - sqlc.arg('retention')::interval;

-- name: ReconcileFailures :exec
update emails as e
set status = case
    when sqlc.arg('hold')::boolean then 'held'
    else 'failed'
  end,
error = case
  when sqlc.arg('hold')::boolean then null
  else (
  select coalesce(j.last_error, sqlc.arg('exhausted_error')::text)
  from jobs as j
  where j.tenant = e.tenant
    and j.task_type = sqlc.arg('task_type')::text
    and j.payload->>'email_id' = e.id::text
    and j.state = 'failed'
  order by j.id desc
  limit 1
  )
end
where e.status = 'pending'
  and exists (
    select 1
    from jobs as j
    where j.tenant = e.tenant
      and j.task_type = sqlc.arg('task_type')::text
      and j.payload->>'email_id' = e.id::text
      and j.state = 'failed'
  )
  and not exists (
    select 1
    from jobs as j
    where j.tenant = e.tenant
      and j.task_type = sqlc.arg('task_type')::text
      and j.payload->>'email_id' = e.id::text
      and j.state <> 'failed'
  );
