-- name: FindAccount :one
select a.user_id, a.email, u.display_name, a.created_at
from accounts a
join users u on u.tenant = a.tenant
  and u.id = a.user_id
where a.user_id = sqlc.arg(user_id)
  and a.state = 'active'
  and u.deleted_at is null;

-- name: ListAccounts :many
select a.user_id, a.email, u.display_name, a.created_at
from accounts a
join users u on u.tenant = a.tenant
  and u.id = a.user_id
where a.state = 'active'
  and u.deleted_at is null
  and a.user_id > sqlc.arg(after_id)::uuid
  and (
    strpos(lower(a.email), lower(sqlc.arg(query)::text)) > 0
    or strpos(lower(u.display_name), lower(sqlc.arg(query)::text)) > 0
  )
order by a.user_id
limit sqlc.arg(page_limit);

-- name: ListAccountsNewestFirst :many
-- One statement, so the total and the page share a snapshot; a page past the end is one row with the total and
-- null account columns.
with matches as materialized (
  select a.user_id, a.email, u.display_name, a.created_at
  from accounts a
  join users u on u.tenant = a.tenant
    and u.id = a.user_id
  where a.state = 'active'
    and u.deleted_at is null
    and (
      strpos(lower(a.email), lower(sqlc.arg(query)::text)) > 0
      or strpos(lower(u.display_name), lower(sqlc.arg(query)::text)) > 0
    )
)
select
  page.user_id,
  coalesce(page.email, '') as email,
  coalesce(page.display_name, '') as display_name,
  page.created_at,
  total.total_size
from (select count(*) as total_size from matches) total
left join (
  select m.user_id, m.email, m.display_name, m.created_at
  from matches m
  order by m.created_at desc, m.user_id desc
  limit sqlc.arg(page_limit)
  offset sqlc.arg(page_offset)::bigint
) page on true
order by page.created_at desc, page.user_id desc;
