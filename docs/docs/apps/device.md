---
title: Device sign-in
description: How a bot, TV app or other device without a browser signs a user in to Tadoku with the OAuth 2.0 device authorization grant (RFC 8628), polls for tokens, and handles each polling answer.
---

# Device sign-in

Read this when your app can't open a browser or receive a redirect, such as a
chat bot or an app on a TV. The user approves on any other device, at
`https://account.tadoku.app/device`.

## 1. Ask for a code

`POST https://account.tadoku.app/oauth/device_authorization` with a form body
holding `scope`, authenticated as in the
[code exchange](./sign-in.md#exchange-the-code). An app with a client secret
must send it here too.

The answer holds:

| Field | Value |
| --- | --- |
| `device_code` | Secret. Keep it in your app; you poll with it. |
| `user_code` | Eight letters, such as `BCDF-GHJK`, for the user to type |
| `verification_uri` | `https://account.tadoku.app/device` |
| `expires_in` | 600: both codes last 10 minutes |
| `interval` | 5: wait at least this many seconds between polls |

Show the user the link and the code where only they see it, such as a private
reply. They sign in, type the code, check that the app's name and code match,
and choose Allow or Deny.

## 2. Poll for tokens

`POST https://account.tadoku.app/oauth/token` every `interval` seconds, with
`grant_type=urn:ietf:params:oauth:grant-type:device_code` and `device_code`,
authenticated the same way.

| `error` | What to do |
| --- | --- |
| `authorization_pending` | The user hasn't answered yet. Poll again after `interval`. |
| `slow_down` | You polled too soon. Add 5 seconds to your interval, and keep the longer interval. |
| `access_denied` | The user chose Deny. Stop. |
| `expired_token` | 10 minutes passed. Stop, and start again if the user wants. |
| `invalid_grant` | The device code is unknown or already used. Stop. |
| `temporarily_unavailable` (`429`) | You reached a [rate limit](./tokens.md#rate-limits). Wait the seconds in `Retry-After`, or `interval` if that is longer, then poll again. |
| `temporarily_unavailable` (`503`) | Tadoku can't answer the poll right now. The response may omit `Retry-After`. Stop, and don't automatically repeat the poll. |

Once the user allows, the next poll returns an access token and a refresh
token. From then on, [refresh and revoke](./tokens.md) them as any other app
does.

## Libraries

In [golang.org/x/oauth2](https://pkg.go.dev/golang.org/x/oauth2),
`Config.DeviceAuth` requests a code and sends only the client ID by default.
If your app has a client secret, include it in that request.

```go
response, err := config.DeviceAuth(ctx, oauth2.SetAuthURLParam("client_secret", config.ClientSecret))
```

`Config.DeviceAccessToken` polls for you. In v0.38.0, it stops with an error
when Tadoku returns 429 or 5xx. To keep polling after a 429, write your own
loop with `Config.Exchange`, as [Shiori](#example-shiori) does.

Set `config.Endpoint.AuthStyle` before polling, even if you write your own
loop with `Config.Exchange`.

- If your app has a client secret, use `oauth2.AuthStyleInHeader`.
- If it has no secret, use `oauth2.AuthStyleInParams`.

With the default `oauth2.AuthStyleAutoDetect`, the library can try a second
authentication method immediately after `authorization_pending`.
That second poll arrives too soon, so Tadoku returns `slow_down` and adds
5 seconds to the polling interval.

## Example: Shiori

Shiori, Tadoku's Discord bot, links a Discord user with the device grant. For
`/link` it asks for a code with `profile:read` and `logs:write`, replies
privately with the verification address and user code, and polls with
`Config.Exchange` once per interval. If a connection drops or Tadoku returns
429, Shiori keeps the code and the interval, including any increases
from `slow_down`. It waits longer if `Retry-After` asks it to and stops when
the code expires.

Once it has the tokens, Shiori reads the user's name from `/me`. If the
connection drops or Tadoku returns 429 or 5xx, Shiori retries with longer
waits between attempts. The retry window ends when the code would have
expired or one minute after Shiori received the tokens, whichever is later.

Shiori stores each user's tokens encrypted and lets `golang.org/x/oauth2`
refresh them. `/unlink` revokes the refresh token. Its source is in
[`services/shiori`](https://github.com/tadoku/tadoku/tree/main/services/shiori).
