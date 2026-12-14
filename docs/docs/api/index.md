---
title: API Reference
description: Public HTTP API contracts for Tadoku services, their URLs, and which credentials the gateway accepts, including for third-party clients.
slug: /api/
---

# API Reference

Read this when you call the Tadoku API or build a client for it.

Tadoku API serves every operation here, and the references reflect `main`.
The [public API v1](./v1/tadoku-api-v-1) for third-party apps has its own
[contract](https://github.com/tadoku/tadoku/blob/main/services/tadoku-api/spec/v1/openapi.yaml).
The other references are filtered public views of the single
[Tadoku API contract](https://github.com/tadoku/tadoku/blob/main/services/tadoku-api/spec/openapi.yaml),
grouped by domain; they describe the routes the Tadoku website calls.

| Domain | Version | Production base URL | Reference |
| --- | --- | --- | --- |
| Public API v1 | 1.0.0 | `https://tadoku.app/api/v1/` | [Browse endpoints](./v1/tadoku-api-v-1) |
| Immersion | 2.0.0 | `https://tadoku.app/api/internal/immersion/` | [Browse endpoints](./immersion/immersion-api) |
| Content | 1.0.0 | `https://tadoku.app/api/internal/content/` | [Browse endpoints](./content/content-api) |
| Profile | 1.0.0 | `https://tadoku.app/api/internal/profile/` | [Browse endpoints](./profile/profile-api) |
| Authorization | 1.0.0 | `https://tadoku.app/api/internal/authz/` | [Browse endpoints](./authorization/authz-api) |
| Identity | 1.0.0 | `https://tadoku.app/api/internal` | [Browse endpoints](./identity/identity-api) |
| Email | 1.0.0 | `https://tadoku.app/api/internal` | [Browse endpoints](./email/email-api) |

## URLs

Append an operation's path to its domain's base URL. For example, `POST /logs`
in the Immersion reference is `POST https://tadoku.app/api/internal/immersion/logs`.
The public API v1 works the same way under `https://tadoku.app/api/v1/`.
`/api/internal` and `/api/v1` are the only API prefixes. A path such as
`/api/immersion/logs` is not an API route: the website answers it with its
HTML `404` page.

The email routes also accept tenant access tokens.

## Authentication

On `/api/internal`, the gateway in front of Tadoku API authenticates a request
in one of two ways:

| Request | Result |
| --- | --- |
| No credentials | Runs as an anonymous guest. Operations without `cookieAuth` work. Operations that need a signed-in user return `401`. |
| `tadoku_session` cookie | Runs as that user. The identity API sets the cookie when the user signs in on the Tadoku website. Some operations also require the administrator role. |

Apart from tenant access tokens on the email routes, the gateway reads no other
credential on `/api/internal`. It ignores a session token sent as `X-Session-Token`, so the request
runs as a guest. On other routes, it rejects a request that has an
`Authorization` header and no session cookie with `401`. The response
definitions on each endpoint describe the expected authorization failures.

This documentation displays request schemas and generated code examples, but
does not send requests from the browser. Interactive requests from the GitHub
Pages origin need a separately reviewed cross-origin authentication policy.

### Third-party clients

Third-party clients, such as e-reader plugins and scripts, use the
[public API v1](./v1/tadoku-api-v-1) with an OAuth access token. The token
acts for the user who authorized the app, within the scopes the reference lists
per operation. `/api/v1` accepts nothing else: no session cookie, no API key
and no personal access token. A token is refused on `/api/internal`.

The public API is not open yet. Its routes sit behind the `oauth-apps` feature
flag and answer `404` for every user the flag does not enable. Until the
authorization endpoints ship, an app has no way to get a token; see
[OAuth and the public API](../architecture/oauth.md).

Anonymous read operations on `/api/internal` need no credentials:

```sh
curl https://tadoku.app/api/internal/immersion/contests/latest-official
```

## Scope

Only public, externally routed API specifications are published here. Internal
service-to-service contracts are intentionally excluded from this site.
