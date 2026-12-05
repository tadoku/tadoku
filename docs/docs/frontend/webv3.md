---
title: Webv3
description: The Tadoku product application on TanStack Start, its navigation and shell, request-scoped API and sibling links, dev-cli overlays, container and preview deployment workflow.
sidebar_position: 3
---

# Webv3

Read this when you run or extend `frontend/apps/webv3`.

Webv3 is the complete Tadoku product application. It serves every Webv2 product
page at the same path, so cutover is a host switch; its links leave the host
only for the account application, the log export download and external sites.

Feature pages: [activity logging](webv3-logging.md),
[contest page](webv3-contest.md), [contest creation](webv3-contest-admin.md),
[content pages](webv3-content.md) and [admin](webv3-admin.md).

Reads that depend on the viewer forward the session: contest lists (the API
decides which unlisted contests each viewer sees), a contest read by ID
(administrators can open deleted contests) and profile contest history
(private contests appear only for their participant and administrators).
Leaderboard standings are otherwise read anonymously and render through
`frontend/apps/webv3/src/components/Standings.tsx`; every board names its scope.

## Stack and ownership

React stays on the workspace's 18.2 version so Paper and the legacy
applications keep their compatibility. No browser-supplied value chooses an
upstream URL.

Numbers use one locale, `en-US`, through `frontend/apps/webv3/src/lib/format.ts`;
every whole count written with its noun goes through `countLabel`. Dates are
formatted by hand or pinned to `en-US` and UTC, and screens read today's date
and the current year from loader data, never from the clock while rendering, so
server HTML and hydration match in every browser locale. The UI calls the list
of logs "activity" and one entry a "log".

[Data reads and mutations](webv3-data.md) covers response parsing, shared
result types, query keys and how mutation hooks settle.

## Navigation and shell

Each shell is a pathless layout route: `frontend/apps/webv3/src/routes/_site/route.tsx`
for member pages and `/admin` for admin pages. Navigation and menus must work
in server-rendered HTML before hydration.

Same-host links go through the router: typed routes use the router's `Link`,
while Paper components take `renderLink` and href strings use `AppLink`, both
from `frontend/apps/webv3/src/components/router-link.tsx`, which keep query and
fragment and leave other origins as plain links. A link that must start a fresh
document, such as a new draft for another account, stays plain.

The theme is chosen in authv2; see [Authv2](authv2.md#forms-and-recovery).

### Avatars

`frontend/apps/webv3/src/components/Avatar.tsx` shows a learner's Gravatar
through the API's avatar endpoint on the public web origin, so the learner's
email and its hash never reach the browser. It falls back to initials with or
without JavaScript and is decorative; the name beside it carries the meaning.

## Local development

From `frontend/`, after `pnpm install --frozen-lockfile`:

```sh
NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/lab-root-ca.crt pnpm webv3
```

The CA path is specific to Lab hosts. Elsewhere, supply the trusted Lab CA
through `NODE_EXTRA_CA_CERTS`; never disable TLS verification. Check ownership
of existing listeners before starting a second instance. Nitro's development
runner uses `self` so SSR stays in the Vite process and page requests do not
race worker initialization.

Loopback runs cannot use the account cookie scoped to `tadoku.dev.lab`, and an
HTTP loopback run supports anonymous reads only. Use an owned HTTPS branch host
for authenticated journeys and mutations.

## Branch routing

The development base is `https://next.tadoku.dev.lab`. From the repository
root, run `dev up --owner <owner>`, then
`dev url --owner <owner> --host next.tadoku.dev.lab '/'`. Run
`pnpm --filter paper-ui build` after changing a Paper component's public types;
the overlay's watcher does not regenerate declarations.

`frontend/apps/webv3/src/lib/urls.server.ts` resolves the API and sibling hosts
from the configured origins and the request Host; forwarded-host or branch
headers cannot choose an upstream. The root loader resolves them once per
request and hydration reuses them; links are never frozen into a build or
shared across requests.

## Flagged release

[Flagged release](webv3-flagged-release.md) covers sending named accounts from
Webv2 to Webv3 before the host switch, and how to turn it off.

## Checks

[Webv3 checks and browser tests](webv3-testing.md) lists the checks, the
browser suite and the fixture accounts its specs use.

## Production container and CI

[Webv3 production container](webv3-container.md) covers the image, its runtime
variables, startup checks and shutdown, the image smoke check and publication.

## Account sessions

`frontend/apps/webv3/src/lib/session.server.ts` reads the session and tenant
role through the [generated client](api-client.md). The gateway host selects
the tenant; no incoming header can. A failed or malformed answer never shows an
account. Loaders use the viewer only for final not-found and permission
decisions; see [query keys and the viewer](webv3-data.md#query-keys-and-the-viewer).

A write checks that the session's account opened the form and reads the role
only for administrator access; the API itself refuses banned accounts. Log in
opens authv2 on the sibling account host with the current page as `return_to`,
which authv2 follows only on the identity API's
[app host allowlist](../tadoku-api/identity.md#http-boundaries).

Logout and every non-GET server function require an exact Origin and reject
non-same-origin Fetch Metadata. Personalized documents and server-function
responses send `Cache-Control: private, no-store` and `Vary: Cookie`.

## Cutover

[Webv3 cutover runbook](webv3-cutover.md) covers moving `tadoku.app` from Webv2
to Webv3: what to change before and during the host switch, how to verify it,
how to roll it back and what to check when a Webv3 alert fires.

## Headers, indexing and sharing

[Headers, indexing and sharing](webv3-indexing.md) covers the security headers
and report-only CSP, canonical URLs, robots and link-preview metadata.

## Server logs

Server failures are recorded as [structured JSON lines](webv3-server-logs.md).
