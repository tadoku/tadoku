---
title: Webv3 headers, indexing and sharing
description: The security headers and report-only CSP Webv3 sends, how its pages name their canonical web-host URL and keep other hosts out of search results, and the metadata search results and link previews read.
sidebar_position: 3
---

# Webv3 headers, indexing and sharing

Read this when you add an inline script, a page or a host to Webv3, or change
what search engines and link previews see.

## Security headers

`frontend/apps/webv3/src/start.ts` sets the security headers. HSTS omits
`includeSubDomains` and `preload` on purpose, so it binds only the host that
sent it. The full CSP is report-only, with no report endpoint, until its
violations have been read.

An inline script must carry the request's nonce: render it with the router's
`ScriptOnce`, as the theme bootstrap in `frontend/apps/webv3/src/routes/__root.tsx`
does, never as a plain `<script>`.

## Indexing

Only the web host is indexable; every other host, such as `next.` or a branch
host, answers `noindex`. [Cutover](webv3-cutover.md) covers what changes when
`tadoku.app` routes to Webv3.

## Sharing metadata

A page a visitor would share sets its head with `sharingMeta` from
`frontend/apps/webv3/src/lib/page-meta.ts`. A private or action page, such as a
form, a learner's own list, a log or a private contest's standings, adds
`noindex` from the same module.
