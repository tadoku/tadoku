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

Merging source that matches the Webv3 workflow's paths, including the shared
lockfile, rolls production once the container journeys, the heap check and the
[release gate](../develop/webv3-release-gate.md) pass on the published image. Require
`webv3 / container journeys / run` and `webv3 / heap check / run` on the exact
reviewed source head before landing such changes.
