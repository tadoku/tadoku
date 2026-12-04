-- name: ListPostNamespaces :many
select posts.namespace, count(*) as document_count
from posts
inner join posts_content on posts_content.id = posts.current_content_id
where posts.deleted_at is null
group by posts.namespace
order by posts.namespace;
