---
title: Webv3 content pages
description: Webv3's manual, CMS pages and blog, their paths, how CMS HTML and post Markdown are sanitized, not-found and unpublished states, and their browser journey.
sidebar_position: 3
---

# Webv3 content pages

Read this when you change Webv3's manual, a CMS page or the blog.

## Rendering rules

Webv3 renders CMS HTML only after `content.server.ts` has passed it through
DOMPurify's default sanitization on the server.

Announcements are part of the server's HTML, and `content.server.ts` renders
their Markdown to sanitized HTML. The page waits at most a second for them;
a slower or failed list shows none, and leaves those already on screen.
