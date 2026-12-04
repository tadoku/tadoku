insert into posts (id, namespace, slug, current_content_id, published_at, created_at, updated_at, deleted_at)
values
  ('10000000-0000-4000-8000-000000000009', 'branch', 'published', '20000000-0000-4000-8000-000000000009', '2026-09-12T11:00:00Z', '2026-09-12T10:00:00Z', '2026-09-12T10:00:00Z', null);

insert into posts_content (id, post_id, title, content, created_at)
values
  ('20000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000009', 'Branch', 'Branch', '2026-09-12T10:00:00Z');
