---
title: Webv3 content pages
description: Webv3's manual, CMS pages and blog, their paths, how CMS HTML and post Markdown are sanitized, not-found and unpublished states, and their browser journey.
sidebar_position: 3
---

# Webv3 content pages

Read this when you change Webv3's manual, a CMS page or the blog.

- `frontend/apps/webv3/src/components/ManualPage.tsx` holds the manual. Its
  text is application code, not CMS content; change it there.
- CMS page bodies are edited in the admin CMS only; see
  [Contributing workflow](../develop/contributing.md#cms-managed-content).
  Webv3 holds no page copy.
- Signed-out reads are cached briefly; see
  [Signed-out read cache](webv3-server-logs.md#signed-out-read-cache).

## Rendering rules

Webv3 renders CMS HTML only after `content.server.ts` has passed it through
DOMPurify's default sanitization on the server. Post Markdown renders with
`react-markdown` and GitHub-flavored Markdown, without raw HTML, through
`rehype-sanitize`'s default schema.
