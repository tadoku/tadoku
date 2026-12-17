---
title: Build an app
description: How a third-party app gets access to a Tadoku account with OAuth 2.1, from creating the app and choosing its permissions to its first call to the public API v1.
slug: /apps/
---

# Build an app

Read this when you build an app, script, plugin or bot that reads or adds
Tadoku logs for its users.

An app never sees a user's password. It sends the user to Tadoku, the user
approves the permissions it asks for, and the app gets an access token that
acts for that user on the [public API v1](../api/v1/tadoku-api-v-1). The user can
remove the app's access at any time.

:::note Not open yet

Apps are behind a feature flag while Tadoku tests them. Until the flag is on
for your account, the pages and endpoints below answer `404`. The metadata
document is always public.

:::

## 1. Create the app

On [account.tadoku.app](https://account.tadoku.app), open Settings, then
**Apps**, and choose **Create app** under Your apps.

| Field | What to enter |
| --- | --- |
| Name | The name people see when they connect your app, next to your display name. |
| Permissions | The most your app may ask for. See [Permissions](#permissions). |
| Client type | **Runs on your server** only if your app can keep a secret where its users can't read it. You then get a client secret, shown once. Desktop, mobile, command-line and browser-only apps keep **Runs on users' devices**. |
| Redirect URLs | Choose **Add URL** for each, written exactly as your app will send it. See [Sign-in flows](./sign-in.md). |

After you create it, the app's page shows its client ID. The client ID is not
a secret.

An account can own five apps. Until Tadoku approves an app, at most 25 people
can connect it, and they see "Not reviewed by Tadoku" when they do.

## 2. Pick a sign-in flow

| Your app | Flow |
| --- | --- |
| Runs on the user's computer and can listen on a local port | [Redirect to a loopback address](./sign-in.md#loopback) |
| A web app on your server, or a mobile app | [Redirect to your registered URL](./sign-in.md#redirect) |
| Can't receive a redirect, but the user can paste a code into it | [The Tadoku code page](./sign-in.md#code-page) |
| A bot or device without a browser | [Device sign-in](./device.md) |

The redirect and code-page flows are OAuth 2.1 Authorization Code with PKCE;
device sign-in is the RFC 8628 device grant. Use a maintained OAuth
client library and configure it from the metadata document:

```sh
curl https://account.tadoku.app/.well-known/oauth-authorization-server
```

It names the issuer, every endpoint, and the grants and client
authentication methods Tadoku supports. Tadoku's tests sign in with
[golang.org/x/oauth2](https://pkg.go.dev/golang.org/x/oauth2). Tadoku is not an
OpenID Connect provider: there are no ID tokens and no "Sign in with Tadoku".

## Permissions

Ask only for what your app uses. The user sees each permission on the consent
screen.

| Scope | The app can |
| --- | --- |
| `profile:read` | See the user's display name and user ID |
| `logs:read` | Read and export the user's logs |
| `logs:write` | Add, edit and delete the user's logs, and choose which of them count toward contests the user joined |

- Ask for scopes in the `scope` parameter, separated by spaces. Each must be
  one your app's permissions include.
- If you later ask a user for more, Tadoku shows consent again for the new
  scopes only. Asking for what they already allowed skips the screen.
- Removing a permission from your app takes it away from every token on the
  next request.
- Email, password, account settings and anything an administrator does are
  never available to an app.

## 3. Call the API

Send the access token in the `Authorization` header, never in a URL or a
form:

```sh
curl -H "Authorization: Bearer $ACCESS_TOKEN" https://tadoku.app/api/v1/me
```

The [v1 reference](../api/v1/tadoku-api-v-1) lists each operation and the scope it
needs. [Tokens, errors and limits](./tokens.md) explains how long tokens last,
how to refresh and revoke them, and what each error means. The
[command-line example](./cli-example.md) puts it all together in one small
program.
