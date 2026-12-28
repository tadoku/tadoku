---
title: Authv2
description: Paper account screens, native and enhanced JSON submissions, recovery, Settings, Apps, app sign-in consent and account deletion, session reads, manual browser smoke and deployment.
---

# Authv2

Read this when you run or extend `frontend/apps/authv2`.

Authv2 is the account application on the [Webv3 stack](webv3.md). Its routes
live in `frontend/apps/authv2/src/routes/`.

## Forms and recovery

Every form must work without JavaScript. The server renders native forms that
post to `/actions/{operation}`; once hydrated, `useAccountForm` in
`frontend/apps/authv2/src/lib/account-form.ts` adopts what was already typed
and sends JSON instead. Both paths go through `sendIdentity()` in
`frontend/apps/authv2/src/lib/identity.ts`, which sends only that form's fields
and maps the API's error codes onto fields or the form.

Branch account hosts do not route `/api/internal`. Native logins reach the API
from the authv2 server, so the login throttle counts them under that server's
address.

The `/actions/{operation}` route accepts only same-origin, bounded,
single-valued forms. Passwords, typed addresses and other account values never
enter URLs; failures redirect with a public error code only. The API does the
same for a recovery link that is expired, used or unknown: it redirects to
`/recovery?error=invalid_recovery_token`, where the visitor asks for a new link.

The theme is stored per browser in the `tadoku-theme` cookie on the domain
authv2 and Webv3 share, not on the account.

An incoming `return_to` is external input. `continuation()` in
`frontend/apps/authv2/src/lib/identity.ts` accepts only HTTPS URLs on the
identity API's host allowlist that still fit the recovery redirect's 2,048-byte
budget when nested in the longest Settings URL; anything else is ignored and
never rendered.

## Apps

Settings → Apps (`/settings?tab=apps`) lists the account's connected apps and
its own apps, each in a table. On a phone each is a list: a connected app's row
opens its details and Remove access in a bottom sheet (`&app=`, its own page
without JavaScript), and one of your apps opens its page. An app's page
(`/apps/<id>`), its Edit (`?view=edit`) and Create app (`/apps/new`) sit under
it. The old `/connected-apps` and `/apps` links redirect to the tab. These
pages read the identity OAuth operations. The API answers them with 404 while
the `oauth-apps` flag is off for the account, so the tab is hidden and the
pages answer 404; no screen reads the flag itself.

Their writes are account forms like any other. Remove access, Delete app and
Regenerate secret confirm in a modal over the page once hydrated; their links
(`&remove=`, `&delete=`, `?view=delete`, `?view=regenerate`) open the same
confirmation, and without JavaScript it is its own page. The redirect URL
editor checks each URL as the API does (`src/lib/redirect-uris.ts` mirrors the
API's rules); without JavaScript it is a textarea. An app's name is fixed once
created, and a suspended or rejected app can only be deleted.

A client secret never enters a URL: a hydrated form shows it from the API's
answer, and a native create or regenerate hands it to the app's page in a
cookie scoped to that page, which expires after a minute and is cleared by the
page's first load.

An app's sign-in opens `/oauth/authorize` with a full page load. The server
reads its query string from the request, because the router's location
re-encodes it, and passes it to the API unchanged. A guest logs in first and
comes back; a request the user already allowed is approved without asking.
Allow and Deny are plain forms posting to `/actions/oauth-decide`, so the
Origin check covers them. When Tadoku sends the code to its own code page,
`/oauth/code`, a cookie scoped to that page hands it the app's name and the
code's 5-minute expiry; without the cookie the page still shows the code.
Refused approvals land on `/oauth/error`. These pages send
`frame-ancestors 'none'`, `X-Frame-Options: DENY` and a `same-origin`
referrer policy. Don't use `no-referrer`: the browser then posts the page's
forms with `Origin: null`, and the Origin check refuses them.

## Account deletion

`/delete-account` redirects in `beforeLoad`, which runs during server rendering
too, so guests and sessions without a recent login are sent to login without
JavaScript. `/deleted` reads no account, and the root loader skips the session
read there.

## Session

`frontend/apps/authv2/src/lib/session.server.ts` reads `GET /identity/session`
through the [generated client](api-client.md), forwarding only the incoming
Cookie and `X-Dev-Branch` headers. Session data is request-scoped: neither the
upstream read nor the rendered response may be cached. An unavailable answer
never invents an account.

`frontend/apps/authv2/src/lib/urls.server.ts` resolves origins per request.
It still accepts `<route>.authv2.` branch hosts while `authv2.tadoku.app`
redirects to `account.tadoku.app`; remove both together. Forwarded host headers
cannot select an upstream.

## Local development

From `frontend/`, after `pnpm install --frozen-lockfile`:

```sh
NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/lab-root-ca.crt pnpm authv2
```

The CA, listener and Nitro runner notes in
[Webv3 local development](webv3.md#local-development) apply here too.

## Branch overlays

Use [Development environment](../develop/environment.md) to start a branch and
obtain its authv2 link. Changes to a Paper component's public types need a full
`pnpm --filter paper-ui build`.

## Checks and manual browser smoke

Use the real API for successful writes in Authv2 browser tests. Simulate a
write only to test a failure the real stack cannot produce.

Before publication, `build-frontend-authv2` runs sign-up, recovery, Settings
and account deletion in Chromium on the built image. These tests use local
API fixtures that still simulate some successful writes, including registration
and profile updates. A skipped test fails the check. See
`frontend/apps/authv2/e2e/README.md` for the full list and manual runs.
Keep TLS verification on, keep reports outside source control and leave
tracing disabled because payloads contain credentials.

## Images and deployment

Production serves authv2 at `account.tadoku.app`; the maintainer owns its
manifests, DNS, certificates and deployment in the separate GitOps repository.
