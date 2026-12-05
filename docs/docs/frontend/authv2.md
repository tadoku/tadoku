---
title: Authv2
description: Paper account screens, native and enhanced JSON submissions, recovery, Settings and account deletion, session reads, manual browser smoke and deployment.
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

Hydrated forms call the identity API under `/api/internal/identity/` on the
tenant's main host, so login throttling sees each visitor's own address. Branch
account hosts do not route `/api/internal`. Native logins reach the API from
the authv2 server, so the throttle counts them under that server's address.

The `/actions/{operation}` route accepts only same-origin, bounded,
single-valued forms. Passwords, typed addresses and other account values never
enter URLs; failures redirect with a public error code only.

The theme is stored per browser in the `tadoku-theme` cookie on the domain
authv2 and Webv3 share, not on the account.
`frontend/packages/paper-ui/src/foundations/theme.ts` owns the cookie's format.

An incoming `return_to` is external input. `continuation()` in
`frontend/apps/authv2/src/lib/identity.ts` accepts only HTTPS URLs on the
identity API's host allowlist that still fit the recovery redirect's 2,048-byte
budget when nested in the longest Settings URL; anything else is ignored and
never rendered. `settingsView()` in `frontend/apps/authv2/src/lib/search.ts`
decides which Settings tab and editor a URL opens.

## Account deletion

`/delete-account` redirects in `beforeLoad`, which runs during server rendering
too, so guests and sessions without a recent login are sent to login without
JavaScript. The identity API makes the authoritative email comparison. `/deleted`
reads no account, and the root loader skips the session read there.

## Session

`frontend/apps/authv2/src/lib/session.server.ts` reads `GET /identity/session`
through the [generated client](api-client.md), forwarding only the incoming
Cookie and `X-Dev-Branch` headers. Session data is request-scoped: neither the
upstream read nor the rendered response may be cached. The server function in
`frontend/apps/authv2/src/lib/session.ts` keeps server configuration and
credentials out of the browser bundle. An unavailable answer never invents an
account.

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

## Branch overlays and base

Use [Development environment](../develop/environment.md) to start a branch and
obtain its authv2 link. Changes to a Paper component's public types need a full
`pnpm --filter paper-ui build`. The base lives in `k8s/dev/base/frontend-authv2/`.

## Checks and manual browser smoke

The Playwright suite in `frontend/apps/authv2/e2e/` is run by hand, never in
CI; its `README.md` says which specs need which setup. Real account journeys
need an owned tenant with native Dev Reader and Dev Admin fixtures; the local
fixtures prove HTTP and SSR behaviour only, not authentication, Oathkeeper,
tenant isolation or routing. Keep TLS verification on, keep reports outside
source control, and leave tracing disabled because payloads contain
credentials.

## Images and deployment

Production serves authv2 at `account.tadoku.app`; the maintainer owns its
manifests, DNS, certificates and deployment in the separate GitOps repository.
The homelab Image Updater writes the development image digest to
`k8s/dev/base/kustomization.yaml`.
