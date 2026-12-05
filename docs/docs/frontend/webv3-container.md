---
title: Webv3 production container
description: The Webv3 container image, its runtime variables and startup checks, how it shuts down, the image smoke check and how main publishes and rolls it out.
sidebar_position: 3
---

# Webv3 production container

Read this when you change Webv3's Dockerfile, runtime variables, startup or
shutdown, or its image smoke check and publication.

`frontend/apps/webv3/Dockerfile` builds the image;
`frontend/apps/webv3/server/plugins/runtime-env.ts` validates its runtime
variables before the server listens. Use `/healthz`, which never calls the API,
for readiness and liveness rather than the homepage.

Production points `TADOKU_API_URL` at in-cluster Oathkeeper; Webv3 never sends
it to browsers, so it may be an `http:` URL. Those Oathkeeper rules cover
`identity/session`, `identity/logout`, `authz`, `content` and `immersion`; a
call to another top-level API path gets a 404 there that Webv3 does not log, so
the rules in `antonve/tadoku-argocd` must gain the path first.

The server stops accepting connections at once on `SIGTERM`, so the Deployment
needs a `preStop` delay that lets the edge remove the pod first.

Never pass credentials as build arguments; the only one is `VITE_BUILD_ID`.
Supply a private CA certificate and `NODE_EXTRA_CA_CERTS` at runtime; see
[Local development](webv3.md#local-development).

From `frontend/`:

```sh
docker build --platform linux/amd64 -f apps/webv3/Dockerfile -t webv3:check .
pnpm --filter webv3 exec playwright install --with-deps chromium webkit
PLAYWRIGHT_OUTPUT_DIR=/tmp/webv3-evidence node scripts/smoke-webv3-image.mjs webv3:check
```

`frontend/scripts/smoke-webv3-image.mjs` runs the image against a synthetic
GET-only API and retains a browser report, container log and result. It proves
container behavior only, not the real API, authentication, DNS, ingress or
deployment. It needs Docker on Linux and Node22, and removes only its own
containers.

A server function's ID comes from its file and variable name
(`frontend/apps/webv3/server-function-id.mjs`), so renaming either makes open
tabs call an unknown ID; see [Webv3 status codes](webv3-status-codes.md).

`next.tadoku.app` follows the `prod` digest automatically through Image Updater
and Argo CD, against the same production backend as Webv2. Merging source that
matches the Webv3 workflow's paths, including the shared lockfile, therefore
republishes the image and rolls production once the
[release gate](../develop/webv3-release-gate.md) passes. Require
`webv3 / container journeys` on the exact reviewed source head before landing
such changes.
