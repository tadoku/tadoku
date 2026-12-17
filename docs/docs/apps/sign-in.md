---
title: Sign-in flows
description: The authorization request a Tadoku app sends, the redirect URLs it may use (loopback, registered or the Tadoku code page), and how it exchanges the returned code for tokens with PKCE.
---

# Sign-in flows

Read this when you write or configure your app's sign-in.

Every app signs users in with Authorization Code and PKCE. Your app opens a
Tadoku page in the user's browser, the user signs in if needed and approves,
and Tadoku hands back a code that only your app can exchange for tokens.

## The authorization request

Open `https://account.tadoku.app/oauth/authorize` in the user's browser with:

| Parameter | Value |
| --- | --- |
| `response_type` | `code` |
| `client_id` | Your app's client ID |
| `redirect_uri` | Where the code goes. See below. |
| `scope` | Space-separated [scopes](./index.md#permissions) |
| `state` | A random value you check when the code comes back |
| `code_challenge` | `BASE64URL(SHA256(code_verifier))` without padding |
| `code_challenge_method` | `S256`. `plain` is refused. |

Create a new random `code_verifier` (43 to 128 characters) and `state` for
every sign-in, and keep both until the code returns. OAuth libraries do this
for you.

If `client_id` or `redirect_uri` is wrong, the app is suspended or rejected,
an unreviewed app already has 25 users, or the user's account is banned,
Tadoku shows the user an error page and never redirects. Every other failure
redirects back with `error`,
for example `access_denied` when the user chooses Deny, or `invalid_scope`.

## Where the code goes

`redirect_uri` must match one Tadoku allows exactly, character for character:
no wildcards, no extra path or query, no trailing slash that the registered
URL lacks.

### Loopback {#loopback}

For an app without a client secret that runs on the user's computer. Listen
on a free port on `127.0.0.1` or `[::1]` and use
`http://127.0.0.1:<port>/<any path>`. You don't register it, and the port can
change every time. `localhost` is not accepted.

### Registered URL {#redirect}

For a web or mobile app. Register its callback in Redirect URLs. It must be
`https`, a private-use scheme containing a dot such as
`com.example.app:/callback` for a mobile app, or an exact
`http://127.0.0.1` or `http://[::1]` URL for local development. An app with a client secret can use only its registered URLs.

### The Tadoku code page {#code-page}

For an app without a client secret that can't receive a redirect, such as a
command-line tool on a server you reach over SSH. Use
`https://account.tadoku.app/oauth/code`. The browser can be on any device:
after approval, Tadoku shows the code there with your app's name, and the
user pastes it into your app. The code lasts five minutes.

## The response

Tadoku redirects to `redirect_uri` with `code`, `state` and
`iss=https://account.tadoku.app`. Before you use the code, check that `state`
is the one you sent and that `iss` is the issuer. On the code page, the user
copies only the code, so there is nothing to check.

A code is single-use and lasts 60 seconds, or five minutes on the code page.

## Exchange the code

`POST https://account.tadoku.app/oauth/token` with a form body:

| Field | Value |
| --- | --- |
| `grant_type` | `authorization_code` |
| `code` | The code |
| `redirect_uri` | The same `redirect_uri` as the authorization request |
| `code_verifier` | The verifier whose challenge you sent |

Authenticate as your app:

- An app with a client secret uses HTTP Basic, or `client_id` and
  `client_secret` in the form. Never both.
- An app without one sends `client_id` in the form.

The response holds an access token, a refresh token, `expires_in` and the
granted `scope`. Read [Tokens, errors and limits](./tokens.md) next.

Users approve once. A later sign-in that asks for the same or fewer scopes
returns a code without showing consent again.
