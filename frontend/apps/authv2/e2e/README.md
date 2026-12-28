# Authv2 browser specs

Use the real API on a [branch tenant](#branch-tenant) for successful writes.
Simulate a write only to test a failure the real stack cannot produce.

Before publication, `build-frontend-authv2` runs `registration.spec.ts`
(sign-up, recovery and account deletion) and the Settings email, rows, avatar
and appearance specs against the built image with local API fixtures.
It runs `malformed-path.spec.ts` against the built image and, with
`e2e/malformed-path-dev.sh`, against a development server on a free port.
`tools/check` runs that script too.
The real-API specs run by hand.

Run the commands below from `frontend/` against a running authv2 server.
Tracing stays off because network payloads can contain credentials. Inspect
and sanitize reports and videos before attaching them to a pull request,
and stop only the server you started.

## Branch tenant

```sh
pnpm --filter authv2 exec playwright install chromium
AUTHV2_BASE_URL=https://<route>.account.tadoku.lab \
  AUTHV2_READER_STATE_FILE=<private file outside the report> \
  PLAYWRIGHT_OUTPUT_DIR=/workspace/.scratch/authv2-smoke \
  pnpm --filter authv2 exec playwright test e2e/credentials.spec.ts e2e/recovery.spec.ts e2e/settings.spec.ts \
    e2e/settings-deletion.spec.ts
```

The tenant needs the seeded Dev Reader and Dev Admin accounts. The suite writes
only to that owned branch tenant and reads held email through its main host with
an Admin cookie. Recovery replaces the Reader password and saves it in
`AUTHV2_READER_STATE_FILE`; delete that file after owner teardown.

A full run uses most of the identity login throttle budget. Space repeat runs,
or reset only the owned tenant's `tenant:tadoku/<route>:identity:login:*`
counters between them.

`e2e/oauth-protocol.spec.ts` runs an app's device sign-in through the branch's OAuth protocol paths. Turn on
`oauth-apps` for the fixture accounts first, as
[Development data](../../../../docs/docs/develop/development-data.md#feature-flags-for-fixture-accounts) describes.

The stale-session and fresh-login tests run only with `AUTHV2_STALE_SESSION_DIR`
set; their comments say which sessions to age, with an owner-scoped task, before
creating the file they wait for.

## Local fixtures

The fixture server on `127.0.0.1:5195` answers identity and Immersion avatar
refresh requests from the Authv2 server. The specs also use Playwright's
`page.route` to answer browser requests for identity (including OAuth),
Immersion avatar images and avatar refreshes. Some existing fixtures still
simulate successful writes, including registration and profile updates.

These tests leave real authentication, gateway routing, DNS, TLS and tenant
persistence unverified. Never point them at a shared API or treat them as live
authentication. Check ports 5184 and 5195 are free, then start this checkout's
server:

```sh
TADOKU_WEB_URL=http://localhost:5195 \
TADOKU_API_URL=http://127.0.0.1:5195/api/internal \
HOST=127.0.0.1 pnpm authv2
```

Session fixture:

```sh
AUTHV2_SESSION_FIXTURE=true \
  PLAYWRIGHT_OUTPUT_DIR=/workspace/.scratch/authv2-smoke \
  pnpm --filter authv2 exec playwright test e2e/smoke.spec.ts
```

The registration and Settings fixtures need an HTTPS web URL, because native
submissions are accepted only from an HTTPS account origin. Restart the server
with `TADOKU_WEB_URL=https://tadoku.lab`, then run:

```sh
AUTHV2_REGISTRATION_FIXTURE=true \
  PLAYWRIGHT_OUTPUT_DIR=/workspace/.scratch/authv2-smoke \
  pnpm --filter authv2 exec playwright test e2e/registration.spec.ts
AUTHV2_SETTINGS_FIXTURE=true \
  PLAYWRIGHT_OUTPUT_DIR=/workspace/.scratch/authv2-smoke \
  pnpm --filter authv2 exec playwright test e2e/settings-email.spec.ts e2e/settings-rows.spec.ts \
    e2e/settings-avatar.spec.ts e2e/settings-appearance.spec.ts \
    e2e/oauth-connected-apps.spec.ts e2e/oauth-your-apps.spec.ts e2e/oauth-app-form.spec.ts e2e/oauth-consent.spec.ts \
    e2e/oauth-code-page.spec.ts e2e/oauth-apps-outage.spec.ts e2e/oauth-apps-phone.spec.ts \
    e2e/oauth-device.spec.ts
```
