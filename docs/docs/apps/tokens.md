---
title: Tokens, errors and limits
description: How long Tadoku access and refresh tokens last, how refresh rotation and revocation work, how to store tokens for many users, the errors the OAuth endpoints and the public API v1 return, and the rate limits.
---

# Tokens, errors and limits

Read this before your app stores tokens or handles a failed request.

## Tokens

| Token | Lasts | Notes |
| --- | --- | --- |
| Access token, `tdk_oat_…` | 1 hour | Send it as `Authorization: Bearer`. It stops working the moment access ends. |
| Refresh token, `tdk_ort_…` | Until 90 days unused | Single-use: each refresh returns a new one. |
| Client secret | Until you regenerate it | Shown once. Regenerating it doesn't disconnect any user. |

Tokens are opaque. Don't parse them; the prefix only helps you spot a leaked
one.

### Refresh

When the access token expires, `POST /oauth/token` with
`grant_type=refresh_token` and the refresh token, authenticated as in the code
exchange. You get a new access token and a new refresh token; store both
before you use them.

- If the request fails on the network, you can retry with the same refresh
  token for 30 seconds.
- After that, using an old refresh token ends the user's whole connection, as
  a stolen token would be used. The user must sign in again.
- `scope` may ask for fewer scopes than the refresh token has, never more.
  The new tokens keep the narrower set.

### Store tokens for many users

A bot or server app keeps one connection per user:

- Store one row per user: their Tadoku user ID (from `GET /api/v1/me`), the
  access token and its expiry, and the refresh token. Encrypt the refresh
  token.
- Refresh when the access token has expired, one refresh at a time per user,
  so two requests don't spend the same refresh token.
- On `invalid_grant`, the user removed your app or the connection ended.
  Delete the row and ask them to connect again.

### Revoke

When a user disconnects inside your app, `POST /oauth/revoke` with `token` set
to the refresh or access token, authenticated as in the code exchange. It
ends that user's connection and all its tokens, and answers `200` even for a
token that is already invalid. Other users are not affected.

### When access ends

A token stops working on its next request when the user removes your app in
Connected apps or signs in from a password recovery link, when the user's
account is banned or deleted, when Tadoku suspends or rejects your app, and when
the app is deleted. The API then answers `401` or `403`. A refresh that fails
with `invalid_grant` means the user must connect again; one that fails with
`invalid_client` can mean your app is suspended or rejected, or its secret changed.

## Errors

While access to apps is limited, `/oauth/token`, `/oauth/device_authorization`
and `/oauth/revoke` return `404` with an empty body if the client ID is unknown
or the app's owner doesn't have access. A deleted app's client ID counts as
unknown.

When the endpoint is available, OAuth errors have a JSON body such as
`{"error":"invalid_grant"}` and `Cache-Control: no-store`.

| `error` | Means |
| --- | --- |
| `invalid_request` | A parameter is missing, repeated or sent in the URL instead of the form |
| `invalid_client` | Unknown client ID, a wrong or missing client secret, a secret sent by an app without one, or a suspended or rejected app (status `401`) |
| `invalid_grant` | The code or refresh token is expired, used, revoked, or doesn't match the app, `redirect_uri` or `code_verifier` |
| `invalid_scope` | A scope the app isn't allowed, or more than the connection has |
| `unsupported_grant_type` | A grant Tadoku doesn't offer |
| `temporarily_unavailable` (`429`) | You reached a [rate limit](#rate-limits). Wait the seconds in `Retry-After`. |
| `temporarily_unavailable` (`503`) | Tadoku can't answer the request right now. The response may omit `Retry-After`. Don't automatically repeat the request. |

The API answers with an HTTP status:

| Status | Means |
| --- | --- |
| `401` | No token, or the token expired or was revoked. `WWW-Authenticate: Bearer`. Refresh once; if that fails, ask the user to connect again. |
| `403` | The token lacks the scope (`insufficient_scope` in `WWW-Authenticate`), your app is suspended (`app_suspended` in the body), or the user may not do this. |
| `404` | Not found, or the user's account doesn't have apps enabled yet. |
| `429` | A rate limit. Wait the seconds in `Retry-After`. |

## Rate limits

| Limit | Applies to |
| --- | --- |
| 60 requests a minute | Each access token |
| 600 requests a minute | Each app, all its users together |
| 60 log writes an hour | Each user, all apps together |
| 30 polls a minute | [Device sign-in](./device.md) polls at `/oauth/token`, per app and client address |
| 30 requests a minute | All other token requests, device authorization and revocation together, per app and client address |

Over a limit, Tadoku answers `429` with `Retry-After`. The numbers may change;
always follow `Retry-After` rather than counting yourself.

## Compatibility

Within v1, Tadoku only adds: new operations, new optional request fields, new
response fields and new error codes. Ignore fields and codes you don't know.
A route that will be removed carries `Deprecation` and `Sunset` headers at
least six months before.
