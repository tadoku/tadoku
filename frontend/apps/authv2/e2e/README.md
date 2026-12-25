# Authv2 browser specs

`build-frontend-authv2` runs `e2e/registration.spec.ts`, sign-up and password
recovery, against each image before it is released. Run the rest by hand, from
`frontend/` against a running authv2 server. Tracing stays off because network payloads can
contain credentials; inspect and sanitize reports and videos before attaching
them to a pull request, and stop only the server you started.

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

The fixtures substitute only the identity API on `127.0.0.1:5195`; real
authentication, gateway routing, DNS, TLS and tenant persistence stay
unverified. Never point them at a shared API or treat them as live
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
    e2e/oauth-code-page.spec.ts e2e/oauth-apps-outage.spec.ts e2e/oauth-device.spec.ts
```

### Consent preview

To look at the consent and device pages by hand, serve the fixture API and a proxy on free ports and point a server
at the fixture (from `frontend/`):

```sh
PORT=5295 PROXY_PORT=5284 AUTHV2_PORT=5286 node_modules/.bin/jiti apps/authv2/e2e/oauth-preview.ts
TADOKU_WEB_URL=https://tadoku.lab TADOKU_API_URL=http://127.0.0.1:5295/api/internal \
  HOST=127.0.0.1 PORT=5286 pnpm authv2
```

Open the proxy's port over HTTPS, for example with `t3-preview`: the proxy presents each request as
`account.tadoku.lab`, so Allow, Deny and Switch account pass the server's account-host check. `/device?user_code=XMHT-FKJH`
is a first connection, `MORE-ACCS` asks for more access and `EXPD-CODE` has expired;
`/oauth/authorize?scope=profile%3Aread+logs%3Awrite` is a reviewed app's return visit from the code page, any other authorize query
a first sign-in. Allow on the device page lands on `/device?result=connected`.
