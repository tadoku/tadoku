---
title: Sign-in recording
description: The sign_ins history written with every new session, its device classification, stored IP address and user agent, the admin read, retention and deletion.
---

# Sign-in recording

Read this before changing how sessions are created, what a sign-in records or
returns to admins, or how long sign-ins are kept.

Every request that creates a session writes one row to `sign_ins` in the same
SQL statement as the session (`RegisterAccount` and `CreateSession` in
`services/tadoku-api/sql/identity/identity.sql`). A request that creates no
session writes nothing, so a refused login or a replayed recovery token leaves
no row.

| Method | Request |
| --- | --- |
| `registration` | `POST /identity/registration` |
| `password` | `POST /identity/login`, including a login to confirm a sensitive change |
| `recovery_link` | `GET /identity/recovery/{token}` |

## What a row holds

A row holds the tenant, user, time, method, browser family and major version,
OS family, client IP address and raw User-Agent. It keeps no token hash and no
link to the session.

The identity HTTP boundary reads the User-Agent header once and passes it with
the resolved client IP as an `identity.Device`
(`services/tadoku-api/features/identity/identity_device.go`), the only place
that classifies and caps them:

- **Families** are read from the full header by an ordered token table, with
  no user-agent library. Browsers are `chrome`, `edge`, `firefox`, `safari`,
  `opera`, `samsung_internet` and `other`; operating systems are `windows`,
  `macos`, `ios`, `android`, `chromeos`, `linux` and `other`. Bots, crawlers
  and headless browsers are `other` for both. Families are best effort: an
  agent that imitates another, such as iPadOS Safari asking for desktop sites,
  is recorded as the one it imitates.
- **Major version** is the leading number after the browser's token, or null
  when it is missing, zero or too large.
- **User agent** is stored as valid UTF-8 without NUL, cut to 512 bytes at a
  character boundary. An absent or empty header stores null.
- **IP address** is the client IP the login throttle uses (see
  `API_IDENTITY_TRUSTED_PROXY_CIDRS` in [Runtime configuration](./configuration.md)),
  stored as `inet` without an IPv6 zone and with IPv4-mapped addresses
  unmapped. A peer address that does not parse, such as a Unix socket, stores
  null.

authv2's no-JavaScript form forwards the browser's User-Agent and the
`X-Real-IP` the edge set on its own request to the API, so those sign-ins record
the browser's families and address. That needs authv2's `TADOKU_API_URL` to
reach the API without passing the edge again (in production, in-cluster
Oathkeeper): the edge overwrites `X-Real-IP` with authv2's pod address.

## Privacy and retention

The IP address and raw User-Agent are personal data, kept for abuse detection.
Only the admin read `GET /profile/users/{id}/sign-ins` returns them, with the
rest of the user's sign-ins of the last 90 days on the business clock, also
for a deleted user. A row past retention is never listed or counted, even before
the purge deletes it.
The privacy page is CMS content, so an admin updates it in the admin CMS.

Sign-ins are kept for 90 days. After the hourly
[expired credential removal](./jobs-operations.md#expired-credential-removal)
has visited every tenant, the worker runs a second pass over the same tenants
within the same five-second budget. For each tenant, `identity.Expiry.PurgeSignIns`
deletes at most 5,000 of the oldest sign-ins older than 90 days on the business
clock, skipping rows a concurrent transaction holds locked; any remainder waits
for the next run. The pass runs for every tenant, including one whose
credential removal failed. A database error is logged for its tenant and the
pass continues. The purge reads through the `(tenant, signed_in_at)` index.

Sign-ins outlive their account: deleting an account keeps them, so its
sign-in history stays available for abuse investigation until the purge removes
them like any other row. `sign_ins` has no foreign key to `accounts` for this
reason. Deleting a tenant deletes the tenant's sign-ins through the foreign key
to `tenants`.
