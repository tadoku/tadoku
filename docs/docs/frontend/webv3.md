---
title: Webv3
description: The Tadoku product application on TanStack Start, its navigation and shell, request-scoped API and sibling links, dev-cli overlays and account sessions.
sidebar_position: 3
---

# Webv3

Read this when you run or extend `frontend/apps/webv3`.

Webv3 is the complete Tadoku product application on `tadoku.app`. Its links
leave the host only for the account application, the log export download and
external sites.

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

No browser-supplied value chooses an upstream URL.

Numbers use one locale, `en-US`, and dates are formatted by hand or pinned to
`en-US` and UTC, so server HTML and hydration match in every browser locale.
Every whole count written with its noun goes through `countLabel` in
`frontend/apps/webv3/src/lib/format.ts`. The UI calls the list of logs
"activity" and one entry a "log".

[Data reads and mutations](webv3-data.md) covers shared result types, reads
that reset with the viewer and how a failed change is reported.

## Navigation and shell

Navigation and menus must work in server-rendered HTML before hydration.

Same-host links go through the router: typed routes use the router's `Link`,
while Paper components take `renderLink` and href strings use `AppLink`, both
from `frontend/apps/webv3/src/components/router-link.tsx`, which keep query and
fragment and leave other origins as plain links. A link that must start a fresh
document, such as a new draft for another account, stays plain.

The router marks a link as the current page when the page's address is under the
link's, or is the link's with a longer query. `renderLink` and `AppLink` turn
that off; a typed `Link` to such an address, like Cancel on an edit page, takes
`activeOptions={{ exact: true }}`.

A tab, period, page number or filter of the page on screen keeps it there, marked
busy, until the next one is ready; a different page that loads slowly shows a
skeleton. `pages` in `frontend/apps/webv3/src/router.tsx` lists which paths are one
page. Such tabs use `PageTabs` and page numbers use `PageNumbers`, which mark the
pressed one at once.

### Avatars

`frontend/apps/webv3/src/components/Avatar.tsx` falls back to initials with or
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

Loopback runs cannot use the account cookie scoped to `tadoku.lab`, and an
HTTP loopback run supports anonymous reads only. Use an owned HTTPS branch host
for authenticated journeys and mutations.

## Branch routing

The development base is `https://tadoku.lab`, also served on
`next.tadoku.lab`. Branch overlays use the `next.` host, because a branch's
bare host serves only `/api/internal`. From the repository root, run
`dev up --owner <owner>`, then
`dev url --owner <owner> --host next.tadoku.lab '/'`.
Run `pnpm --filter paper-ui build` after changing a Paper component's public
types; the overlay's watcher does not regenerate declarations.

An edit under `frontend/packages/paper-ui/src` reloads the page instead of
updating it in place. Webv3 imports Paper's built bundle, and the overlay's
watcher rebuilds Paper's components into one module that also exports values
such as `BUTTON_VARIANTS`, which React Fast Refresh cannot accept. The reload
closes open menus and drawers and drops unsaved form input. To verify a Paper
edit, wait for the reload, repeat the interaction and check the change. The Pod
UID and image must stay the same, and `dev logs --owner <owner> webv3` shows a
`page reload` line that names a file under `paper-ui/dist`. To prove HMR
without navigation, edit one of Webv3's own components.

`frontend/apps/webv3/src/lib/urls.server.ts` resolves the API and sibling hosts
from the configured origins and the request Host; forwarded-host or branch
headers cannot choose an upstream. The root loader resolves them once per
request and hydration reuses them; links are never frozen into a build or
shared across requests.

## Account sessions

`frontend/apps/webv3/src/lib/session.server.ts` reads the session and tenant
role through the [generated client](api-client.md). The gateway host selects
the tenant; no incoming header can. A failed or malformed answer never shows an
account. Loaders use the viewer only for final not-found and permission
decisions; see [query keys and the viewer](webv3-data.md#query-keys-and-the-viewer).

A write checks that the session's account opened the form and reads the role
only for administrator access; the API itself refuses banned accounts.

Logout and every non-GET server function require an exact Origin and reject
non-same-origin Fetch Metadata. Personalized documents and server-function
responses send `Cache-Control: private, no-store` and `Vary: Cookie`.
