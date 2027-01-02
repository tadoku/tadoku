# Accounts and sessions

## Find it

Main-site **Log in** or **Sign up** opens authv2 on the matching account host;
see [Authv2 account screens](#authv2-account-screens). Use a separate browser
context for each identity.

## Verify

- Follow Log in from a main-site deep link, sign in with a synthetic fixture,
  and verify the return URL, logged-in navigation and an authenticated API result.
  Reload: session and role-dependent controls should remain correct.
- Interrupt a login request submitted with Enter on Log in. After the error
  appears, check that Log in has focus and pressing Enter retries.
- Open a branch contest's registration page anonymously with multiple query
  parameters: it answers 307 to login with the absolute URL, path and query
  included, in `return_to` (the server never receives a fragment). Open `/logs/new` anonymously with
  query parameters and a fragment: it shows a sign-in prompt whose hydrated
  **Log in** link carries the full URL, fragment included, in `return_to`.
  After fixture login and reload, the browser must show that same protected page
  and URL.
- Submit a recovery request with a synthetic address and an allowed `return_to`.
  On success, check that `/recovery?sent=1` keeps the destination and the tab
  title reads "Check your email · Tadoku". With JavaScript, focus should land
  on the "Check your email" heading and Tab should reach "send another link".
  A failed request should keep the form and its original title.
- For registration, settings or recovery changes, use a new uniquely named
  disposable identity. Exercise validation, successful submission, profile and
  password settings, forced reauthentication, logout and recovery mail. Confirm
  logout removes access to protected pages; hiding the menu is not authorization
  proof.
- For admin access changes, test administrator, reader and anonymous contexts
  through the real gateway. Check the API denial as well as the UI.

## Traps

Do not retain session cookies, recovery URLs or recovery tokens in evidence.
Canonical accounts serve everyone using the base: changing their password, name,
roles or session affects others. Don't mock CSRF, fabricate JWTs, inject cookies
or bypass the UI login when claiming a browser E2E. No frontend may clear
identity cookies when an unrelated API returns 401.

Confirm actual branch API responses rather than treating an API port-forward as
the public journey. The development base exposes the identity and email paths
through shared Oathkeeper rules that a frontend overlay does not deploy; until a
changed rule and its backend are deployed, the combined live boundary is
unverified. After production gateway changes, follow
[Identity gateway configuration](../../../../../docs/docs/operations/identity-gateway.md#production).

## Recovery and settings API journey

[Identity accounts and sessions](../../../../../docs/docs/tadoku-api/identity.md)
describes the operations; `services/tadoku-api/e2e/` holds their HTTP cases.
Live, use the branch main API URL printed by `dev url` with an allowed HTTPS
Origin and JSON bodies; authv2 screens may be unavailable independently of the
API. Request recovery for the branch Dev Reader, read the held
`account.recovery` message as Dev Admin through the public cookie gateway,
follow `params.recovery_url`, set a new password and log in. Confirm overlay
headers, tenant identity, a fresh secure cookie and rejection of the old password
and sessions. Open the used link and an invented one: both show the same recovery
page, which says the link is invalid and sends a new one.

Administrator-cookie checks need deployed identity callback wiring and a real
administrator session; opening a login page does not provide one. Report a
missing prerequisite explicitly: a bearer read, API port-forward or local
gateway does not satisfy this journey. Do not change shared credentials or roles
to get around it.

## Authv2 account screens

Read [Authv2](../../../../../docs/docs/frontend/authv2.md) and the
[authv2 manual smoke](../../../../../frontend/apps/authv2/e2e/README.md), which
covers the real-API journeys and the opt-in local fixtures. CI checks sign-up, recovery, Settings and
account deletion on the built image with a stand-in API. The real-API journeys
run by hand. Disclose which upstreams used fixtures.

- Obtain the link with `dev url --owner <owner> --host account.tadoku.lab '/login'`
  and confirm the document's overlay `X-Dev-Backend` before claiming branch
  behavior. After owner-scoped teardown, require no owned resources and a healthy
  base authv2.
- With JavaScript disabled, register a disposable account, reload Settings, log
  out and log in again. Enter values before delayed hydration, submit after it,
  and verify the values survive and the browser posts JSON to the tenant's
  main-host `/api/internal/identity/*`, not authv2's `/actions/*` fallback.
  Inspect labels, keyboard focus, pending states, errors and mobile containment.
- In registration and Settings, submit a space followed by one letter. The
  hydrated form should flag the display name without sending a request. Submit
  32 characters followed by a space and reload Settings. The saved name should
  contain all 32 characters without the space.
- Log in with an allowed `return_to` and require that exact destination; a
  foreign one must never be rendered, carried or followed.
- From Settings → Security, open Delete account with Enter, then use Cancel.
  Each destination's main heading should have focus. Leave the address blank.
- On a branch, follow the account logo to Webv3 home and "Export your logs first"
  on Delete account to your Activity page. Both should stay on the branch's Webv3 host.
- Open `/deleted` directly and follow "Go to Tadoku" to the same branch's Webv3
  home page. This check needs no account.
- With Apps enabled, open Create app with Enter. Name should keep autofocus.
  Create a disposable public app using "Runs on users’ devices". The new app's
  heading should receive focus without a navigation.
- On an app's page, open Edit with Enter, use Cancel, go Back, then save a
  change. The page heading should have focus after each step. On Edit, Cancel
  and the back link should not be exposed as the current page.
- In Settings → Apps, open Delete for a disposable app. Cancel should have
  focus and its accessible description should include every consequence.
- Open Settings → Apps in two tabs with a disposable app connected. Remove
  access in each tab. Expect success in the first and a 404 in the second.
  The second tab should ask you to reload to check, as should a 503 in the
  Settings fixture. Reload and confirm the connection is gone.
- With `oauth-apps` enabled, run `e2e/oauth-publication.spec.ts` on the branch
  with an eligible account in `AUTHV2_READER_EMAIL` and `AUTHV2_READER_PASSWORD`.
  In Create app and Edit, verify publication starts unchecked. Choose
  `logs:write` and publish. Check the byline preview and save. In a signed-out
  context, follow Public profile and the developer’s name. Confirm the page
  lists only the requested permissions and becomes unavailable after deletion.
- Run `e2e/oauth-attribution.spec.ts` with the same account. Connect a private
  app with `logs:write`, then publish it. In Connected apps, choose Show app
  on logs, cancel and check the choice is still available. Confirm and reload.
  Expect Shown on new logs. Disconnect and reconnect by device code. The app
  name disclosure should appear before Allow and credit should persist.
- With `oauth-apps` enabled, open the same pending device code in two tabs
  at `/device`. Choose Allow in both. The first tab confirms the connection.
  The second says that trying again didn’t change the original decision.
- For device polling limits, run `TestOAuthDevicePollRateLimit` and
  `TestOAuthTokenRateLimit` through the HTTP E2E gateway. The 31st poll in a
  minute from the same app and address gets 429 with `Retry-After`. Refresh
  and revocation still work. When those requests reach their own limit,
  polling a pending device code still returns `authorization_pending`.
- Delete a disposable account through Settings, once with JavaScript and once
  without, never Dev Admin or a fixture. With a branch API and worker, check the
  data effects as [Account deletion](../../../../../docs/docs/tadoku-api/account-deletion.md)
  describes.
- Keep the local generated route tree current: syncing a stale tree makes the
  overlay regenerate it and reload, which breaks an HMR proof.
- Verify `/healthz` independently of API availability.

## Webv3 account bridge

`frontend/apps/webv3/e2e/account.spec.ts` covers sign-in return, the account
menu, logout and SSR viewer isolation. Live, start from
`dev url --owner <owner> --host next.tadoku.lab '/pages/manual?source=next#entry'`,
sign in through the sibling account host and confirm the exact return, then log
out and confirm `GET /identity/session` on the branch API returns no account for
the old cookie. Keep traces, videos and storage dumps off for authenticated
runs.
