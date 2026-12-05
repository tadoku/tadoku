---
title: Webv3 status codes and failure pages
description: Which HTTP status each Webv3 page answers when its data is missing or its main read fails, what renders then, and which of those responses count toward the 5xx burst alert.
sidebar_position: 3
---

# Webv3 status codes and failure pages

Read this when a Webv3 page or loader decides what to show for missing or
unavailable data, or when you read Webv3's 5xx responses.

| Situation | Status | Renders |
| --- | --- | --- |
| A page for one resource, such as a contest, profile, log, blog post or CMS page, whose main read finds nothing | 404 | The route's not-found view |
| That page's main read fails | 503 | The error page, with Try again |
| A list, the home page, or a section beside a page's main read fails | 200 | That section's own failure state |
| A call to a server function this build doesn't have, such as from a tab loaded before a release | 409 | Plain text, with `X-Tadoku-Outdated-Build: true`; the tab reloads once |

A loader fails its page with `pageUnavailable` from
`frontend/apps/webv3/src/lib/page-status.ts`, passing the main read's query. Use
`notFound()` for missing data; never fail a page for a section it can render
without.

A route answers 404 for any path parameter its server function's input schema
would reject, by parsing with that schema; otherwise the rejection fails the
page with 500.

The 409 keeps open tabs calling renamed or removed functions after a release
out of the burst alert; `frontend/apps/webv3/src/lib/outdated-build.ts` reloads
the tab at most once in five minutes.

Each 5xx response writes one `ssr_error` [server log](webv3-server-logs.md)
line. The edge counts every 5xx toward the Webv3 5xx burst alert, which opens
an incident for the owner, so an API outage that fails resource pages can trip it.
