---
sidebar_position: 6
title: OAuth threat model
description: The OAuth protocol rules Tadoku enforces, each with the threat it answers, its mitigation and the negative E2E scenario that proves it.
---

# OAuth threat model

Read this with [OAuth and the public API](oauth.md) when you change how a token
is issued, checked or revoked. Its rule numbers are the ones that page and the
code cite.

Each rule comes from OAuth 2.1, the Security BCP (RFC 9700) or the grant's own
RFC. Each has a negative E2E scenario run against a branch tenant, and a flow
is not enabled until the scenarios of every rule it touches pass.

| # | Rule and threat | Mitigation | Negative E2E scenario |
| --- | --- | --- | --- |
| 1 | PKCE with S256 for every client. Threat: an intercepted code is redeemed by another app | Authorize refuses a missing `code_challenge` and any method but `S256`. The code stores the challenge; the token endpoint compares `BASE64URL(SHA256(code_verifier))` in constant time | `plain`, no method or no challenge redirects with `invalid_request`; a missing verifier gets `invalid_request` and a wrong one `invalid_grant` |
| 2 | Redirect URIs match exactly. Threat: a code delivered to an attacker's URL | Byte-exact comparison with the app's URLs, without wildcards, prefixes or normalization. Apps without a secret may also use `http://127.0.0.1` and `http://[::1]` with any port and path, and the code page, without registering them. A fragment or userinfo is always refused | Against a registered URL, a trailing slash, extra query, other path or `http` for `https` each get the error page and no redirect; so do `localhost`, a fragment, userinfo, and loopback for an app with a secret |
| 3 | Codes are single-use, short-lived and bound to app, redirect URI and challenge. Threat: code replay | One transaction marks the code used. A second redemption always fails. It revokes the lineage while the [used code is retained](./oauth.md#expired-credentials) | Replay gets `invalid_grant`. Replay before cleanup ends access (401). Replay after cleanup leaves access intact (200). An expired code, another `client_id` or another `redirect_uri` gets `invalid_grant` |
| 4 | Tokens never travel in URLs. Threat: tokens leaked through history, logs and referrers | Only `response_type=code`. The API reads a token only from the `Authorization` header | `response_type=token` redirects with `unsupported_response_type`; `access_token` in a query or form gets 401 |
| 5 | Refresh tokens rotate and reuse revokes the grant. Threat: a stolen refresh token | Each refresh issues a new pair; the previous token is accepted only for 30 seconds. Later reuse before expiry ends the grant and writes an audit record | Reusing a rotated token after the grace gets `invalid_grant`, the grant's access token gets 401 and an audit record exists |
| 6 | Apps with a secret authenticate at the token endpoint. Threat: impersonating a server app | Secrets are stored hashed and compared in constant time; one authentication method per request | No secret, a wrong secret or a regenerated old secret gets 401 `invalid_client`; Basic and form credentials together get `invalid_request` |
| 7 | `state` returns unchanged, responses carry `iss` and metadata is published. Threat: mix-up and CSRF against the app | Success and error redirects carry `state` byte for byte and `iss`; the metadata document names every endpoint | An error redirect carries `state` and `iss`; `issuer` in the metadata equals the branch's account origin |
| 8 | No open redirect. Threat: Tadoku used to send users to an attacker | An unknown app, a missing or unregistered redirect URI, or a suspended or rejected app shows an error page and never redirects | Each case answers the error page without a `Location` header |
| 9 | Consent cannot be framed and its approval is CSRF-protected. Threat: clickjacking or a forged approval | The consent page sends `frame-ancestors 'none'`. Approval needs the session and passes the same-origin check of every authv2 form action | The page carries the header; an approval from another origin or without a session issues no code |
| 10 | Device codes are high-entropy and hashed; user codes are short, unambiguous, expire and are throttled. Threat: guessing a user code | User codes are eight letters without vowels; past ten code entries in 15 minutes a user is refused, as login does | The eleventh wrong entry gets 429; an expired user code is refused |
| 11 | Polling honours the interval and answers with the RFC 8628 errors. Threat: polling floods | The device code records the last poll and its interval; an early poll answers `slow_down` and raises the interval by 5 seconds for every later poll | Polling before approval gets `authorization_pending`, too fast `slow_down`, again sooner than the raised interval `slow_down`, after denial `access_denied`, after expiry `expired_token` |
| 12 | Revocation ends the grant's tokens and answers 200 for unknown tokens. Threat: an unlinked app keeps access | Revoking a [retained token](./oauth.md#expired-credentials) ends its grant. Purged, unknown and other apps' tokens return 200 and change nothing | Revoking with the newest refresh token makes the access token return 401. Revoking with a purged token or another app's token returns 200 and leaves access intact |
| 13 | Token responses are `no-store` and errors use the standard codes. Threat: cached tokens; clients that misread errors | Every token, device and revocation response, success, error or 429, sends `Cache-Control: no-store`; only RFC error codes | Each response carries the header; an unknown grant type gets `unsupported_grant_type` |
| 14 | A token never carries more than the user approved or the app is allowed. Threat: scope escalation | Authorize checks scopes against the app's set; refresh may only narrow; each v1 operation checks its scope | A scope outside the app's set gets `invalid_scope`; a wider refresh gets `invalid_scope`; a `logs:read` token creating a log gets 403 `insufficient_scope`; any token on `/api/internal` gets 401 |

The existing pipeline also applies to every token: the ban gate refuses a
banned user's token, account deletion removes grants with the account,
password recovery removes every grant, and a suspended app's requests get 403
`app_suspended`.
