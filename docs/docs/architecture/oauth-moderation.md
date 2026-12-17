---
sidebar_position: 6
title: OAuth app moderation
description: How administrators review OAuth apps, what each moderation action does to an app's tokens and connections, and what it records.
---

# OAuth app moderation

Administrators review apps on Applications in Webv3's admin area, which calls
`/profile/oauth-apps`, `/profile/oauth-apps/{id}` and
`/profile/oauth-apps/{id}/moderation`. `oauthAccountRoutes` runs
`api.AdmitOAuthAdmin` before a route decodes its path or body: a guest gets
401, a signed-in caller without `oauth-apps` 404, and anyone else but an
administrator 403.

| Action | From | Result |
| --- | --- | --- |
| Approve | Needs review | Approved: lifts the 25-user limit and the "Not reviewed by Tadoku" note |
| Suspend | Needs review, Approved | Suspended: its tokens get 403 `app_suspended`, refreshes and sign-ins fail; connections stay |
| Unsuspend | Suspended | Back to Approved, or Needs review if it was never approved |
| Reject | Needs review, Approved, Suspended | Rejected for good: every grant and token is revoked |
| Delete | Any | The app, its grants and tokens are removed; its logs stay |

Every action but Approve needs a reason, which the owner sees for a suspension
or rejection. Each writes an audit record naming the administrator, the app and
the reason in the same transaction, and a change from a status the action does
not allow answers 409 `app_status_changed`.

[Webv3 admin](../frontend/webv3-admin.md) describes the page.
`TestOAuthAdminApps` in `services/tadoku-api/e2e` proves each action's effect
on tokens, refreshes and sign-ins. The token callback still finds a suspended
app's token, and `AdmitAccessToken` reads the app's status from Postgres on
every request, refusing it after the flag check and before any rate limit is
charged.
