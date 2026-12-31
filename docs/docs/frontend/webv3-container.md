---
title: Webv3 production container
description: The Webv3 container image, its runtime variables and startup checks, how it shuts down, the image smoke and heap checks and how main publishes and rolls it out.
sidebar_position: 3
---

# Webv3 production container

Read this when you change Webv3's Dockerfile, runtime variables, startup or
shutdown, or its image smoke and heap checks and publication.

Production points `TADOKU_API_URL` at in-cluster Oathkeeper; it may be an
`http:` URL. Those Oathkeeper rules cover `identity/session`,
`identity/logout`, `authz`, `content`, `immersion` and `profile`; a call to
another top-level API path gets a 404 there that Webv3 does not log, so the
rules in `antonve/tadoku-argocd` must gain the path first.

The server stops accepting connections at once on `SIGTERM`, so the Deployment
needs a `preStop` delay that lets the edge remove the pod first.

The server keeps an idle connection open for 5 minutes
(`frontend/apps/webv3/server/plugins/keep-alive.ts`); the gateway must close it
sooner, and does after 3 seconds. With Node's default of 6 seconds, a server
that stalled for a few seconds closed connections whose next request was
already waiting, and the gateway answered those requests with a 503.

`node frontend/scripts/smoke-webv3-image.mjs --help` describes the image smoke
check. `node frontend/scripts/smoke-webv3-heap.mjs --help` describes the heap
check, which fails an image that keeps finished requests in memory.

On ready pull requests and releases, three runners check the image in parallel.
For releases, each pulls the same published image by digest. The
`runtime` runner checks the server and page budgets. The `browsers` runner
runs the full browser suite and checks client error reports. The `array`
runner repeats the language tests with a list of allowed languages. The
`run` check requires all three. Browser reports are in
`webv3-container-journeys-browsers` and `webv3-container-journeys-array`.
Locally, one process runs all three checks by default.

The smoke check also fails when a first visit to the home, contest or profile
page takes more requests, more KiB of scripts, styles, fonts and images, or
more milliseconds until it has hydrated than the budget in
`frontend/scripts/smoke-webv3-budget.mjs`. Hydrated means the server-rendered
announcement's Dismiss button is enabled. It contacts only the container. The
`webv3-container-journeys` artifact's `page-budget.json` keeps every run's
numbers and lists every request with its size. The size of the HTML itself has
no budget. The time is the fastest of three cold visits. Its limit, 1500 ms, is
more than four times what GitHub runners measured in December 2026 (240 to 330
ms), so a busy runner does not block a release, but a page that hydrates 1.2
seconds later does. Two pull requests that each fit can exceed the budget
together on `main`, which blocks the release until one shrinks or the limit is
raised.

Merging source that matches the Webv3 workflow's paths, including the shared
lockfile, rolls production once the container journeys, the heap check and the
[release gate](../develop/webv3-release-gate.md) pass on the published image. Require
`webv3 / container journeys / run` and `webv3 / heap check / run` on the exact
reviewed source head before landing such changes.
