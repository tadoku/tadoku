---
title: Webv3 checks and browser tests
description: The Webv3 build checks, its Playwright browser suite, the deployed branch tenant credentialed runs use, and the shared fixture accounts and login budget every spec relies on.
sidebar_position: 3
---

# Webv3 checks and browser tests

Read this when you run Webv3's checks or browser suite, or write a spec that
needs an account.

From `frontend/`, with Node 22 and the development server running:

```sh
pnpm --filter webv3 typecheck
pnpm --filter webv3 lint
pnpm --filter webv3 build
pnpm check:paper-boundaries
NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/lab-root-ca.crt pnpm --filter webv3 test:e2e
```

The browser suite lives in `frontend/apps/webv3/e2e/`, one spec per feature
area; each feature page's checks section says what its spec covers. A spec
reads `WEBV3_BASE_URL` for the server under test and `TADOKU_API_URL` to compare
pages with the API, and skips what its environment cannot run rather than
failing. A skip names a missing environment variable, never missing tenant data.
Specs that write create their own
data in the selected tenant, never assume it is empty and never depend on an
earlier run, another spec's data or a seeded round's dates. Specs select elements
by role, label or text; a CSS class is styling, not a contract.
Members must have an account at least 28 days old to create contests, so a
branch tenant's Dev Reader is at least two months old, even after a base reseed.
Seeding keeps an existing Dev Reader, so a tenant created before this rule can
still have a younger one. Then, or if Dev Reader reaches the limit of 12
contests per year on a reused tenant, switch to a fresh tenant. Deleted
contests still count. Dev Admin is exempt.
The suite runs every spec in Chromium. A WebKit project, Safari's engine, also runs
`release-journey.spec.ts`, `production-canary.spec.ts` and `client-errors.spec.ts`,
the journeys a release depends on and the browser error reports; the `testMatch`
of the `webkit` project in `frontend/apps/webv3/playwright.config.ts` lists them.
Install both browsers through Playwright, with `playwright install chromium webkit`.
WebKit also needs its system libraries, which `playwright install --with-deps webkit`
installs with apt. `PLAYWRIGHT_OUTPUT_DIR`
selects where reports and screenshots go, defaulting to a temporary directory
outside the source tree.

Chromium runs with HTTP/2 disabled. A branch's Vite server sends each page as
about 200 module requests, and the development ingress closes an HTTP/2
connection after 1,000 requests, failing whichever modules are in flight; that
page then never hydrates. A wider timeout cannot help it.

## Credentialed runs and fixture accounts

Tests that need an account run against a development-cluster deployment of the
pull request's branch with its own tenant: a dev-cli branch, whose `tenant` hook
seeds Dev Reader, Dev Organizer and Dev Admin into `tadoku/<route>` (see
[Branch tenants](../develop/development-data.md#branch-tenants)). Pull-request
deploys create no fixture accounts and no administrator; to run the credentialed
suite there, the fixture accounts must first exist in the branch tenant and
their credentials be supplied through the variables that
`frontend/apps/webv3/e2e/env.ts` lists.

Without the Dev Reader credentials, tests that need an account skip; the
container smoke runs that way.

Every Webv3 release runs the whole suite this way first: the
[release gate](../develop/webv3-release-gate.md) deploys a fresh
branch tenant whose Webv3 host is served by the development base running the
published image, and tags `prod` only when the suite passes there with no skip
outside the gate's allowlist. A spec must therefore pass against the built
image as well as the Vite overlay: wait for a hydrated control before measuring
or using it, measure a layout until content that arrives after hydration has
settled, and after a client navigation wait for the new page's content before
counting what it does or does not show.

Specs get accounts only from the fixtures in
`frontend/apps/webv3/e2e/logging-fixtures.ts`, never by signing in or
registering themselves:

- `readerContext` and `adminContext` hold Dev Reader's and Dev Admin's shared
  sessions. Use them when signing in is incidental and the test's writes are
  safe to repeat. Never log them out, and restore any role change before the
  test ends.
- `organizerContext` needs `E2E_ORGANIZER_EMAIL` and `E2E_ORGANIZER_PASSWORD`
  for a regular member old enough to create contests with contest moderation
  enabled. The release gate supplies Dev Organizer's credentials. The test
  creates its own contest and reuses it on repeat runs to stay within quota.
- `learner` is a newly registered, signed-in account for one test, with its ID
  and credentials. Use it only when the test writes as an untouched account,
  such as one with no logs or no registrations.
  The API refuses contest creation to accounts younger than 28 days, so a
  learner cannot create contests.
- `newcomer` has the same shape but is one untouched account shared by every
  test in a worker. Use it when the test only reads a new account's pages, and
  never write as it: a write would change what the other tests see.
- `returningLearner` has the same shape but is one stored account reused across
  tests and runs. Use it when the test needs a young, signed-in account and its
  writes are safe to repeat.
- `loginLearner` is that stored account's credentials. Use it with `signIn`,
  `authenticate` and `logOut` when the test is about signing in, signing out or
  switching accounts through authv2. Each test that takes it may sign in once.

The identity API admits ten logins per account, fifty logins per tenant and
client IP, and ten registrations per tenant and client IP, each in 15 minutes
(`services/tadoku-api/features/identity/identity_service.go`). The stored learner records its logins; after eight
in 15 minutes the fixtures register a replacement. Switch to Dev Admin with
`adminCookies` rather than typing its password, because every login with a shared
fixture account spends from a budget no replacement can restore. A complete run
must stay repeatable straight away on the same tenant: a test that adds a
login with a fixture account on every run must keep two consecutive runs within
the login budgets.

`dev up` turns the registration limit off for a branch's own API
(`API_IDENTITY_REGISTRATION_LIMIT_DISABLED` in `.dev/tadoku-api.yaml`), as the
release gate deploys one, so give a test its own `learner` whenever that keeps it
isolated. A Webv3-only branch uses the shared development API, which keeps the
limit: there an eleventh registration in 15 minutes waits in its fixture, apart
from the test's timeout, until the window ends.

A spec may change Dev Finished Round's seeded Dev Reader log, since the round
keeps its saved score.

A page's own upstream reads happen on the server, out of the browser's reach,
and the deployed branch's server cannot reach the machine running the suite.
`frontend/apps/webv3/e2e/fault-server.ts` therefore starts this checkout's
development server with its API behind a local proxy to `TADOKU_API_URL` that
answers chosen requests with a status, a dropped connection, a malformed body
or a delay. `outages.spec.ts` uses it to test failed reads and recovery.
The proxy can also supply a stand-in JSON response
when the tenant cannot provide the data a page needs on demand. For example,
`home.spec.ts` supplies a contest on its first day as the latest official round.

In the Webv3 browser suite (`frontend/apps/webv3/e2e/`), do not fake a
successful write. The only exception is a language change in
`admin-languages.spec.ts`, which only a production administrator can make.
The rule does not cover Authv2's browser tests. `registration.spec.ts` and
`settings-email.spec.ts` in `frontend/apps/authv2/e2e/` run against local
identity API fixtures that answer writes with success.
[Authv2 checks](authv2.md#checks-and-manual-browser-smoke) and
`frontend/apps/authv2/e2e/README.md` describe those fixtures and what they
leave unverified.

`frontend/apps/webv3/e2e/release-journey.spec.ts` is the signed-in journey a
release depends on: a newly registered learner logs in through authv2, logs,
submits to a contest, finds the log in their profile and the standings, edits
and deletes it, and logs out.

`frontend/apps/webv3/e2e/client-errors.spec.ts` checks that an uncaught error and
an unhandled rejection on a page each send one report without the page's query,
that the server accepts a report carrying tokens and an email address, and that
the report endpoint answers 400 to a body it cannot accept. The
[container smoke](webv3-container.md) then finds the error's `client_error` line
in the container's log. `outages.spec.ts` checks that a page whose main read
failed sends no report, and `announcements.spec.ts` that dismissals a browser
cannot save send one `handled` report per page load.

`frontend/apps/webv3/e2e/mutation-freshness.spec.ts` checks that a page visited
before a save, an administrator's edit, a registration or a moderation removal
shows the change when reached again through the router, with no document load.
Its assertions don't wait for the server: the API serves every board as of the
writes committed before the read, so only the browser's cache can be stale.

`pnpm --filter webv3 build` creates a local Node build in `.output`. This is a build
check; it does not publish or deploy the application.
