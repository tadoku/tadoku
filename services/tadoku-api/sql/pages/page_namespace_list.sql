-- name: ListPageNamespaces :many
select pages.namespace, count(*) as document_count
from pages
inner join pages_content on pages_content.id = pages.current_content_id
where pages.deleted_at is null
group by pages.namespace
order by pages.namespace;
