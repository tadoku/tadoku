---
title: Identity accounts and sessions
description: Tenant-owned accounts, password/session security, recovery and settings, account reads and the identity feature contracts.
---

# Identity accounts and sessions

## HTTP boundaries

Return URLs and mutation `Origin` headers must be on the app host allowlist,
`allowedURL` in `services/tadoku-api/features/identity/identity_values.go`.

The Oathkeeper session callback resolves the tenant only from the trusted
branch selection. Its caller must forward the complete Cookie header and that
selection; neither a frontend host nor another cookie may change the tenant.

## Accounts and passwords

The contract types the account `email` as a plain string, not `format: email`,
because responses carry the stored address, which may be an imported address
that is not RFC-valid.

## Sessions and cookies

Each tenant has its own session cookie, and the service selects only the exact
name for its context tenant, so a branch cookie never authenticates on a
production host and renaming a foreign token cannot cross the tenant boundary.
Names and lifetimes are set in
`services/tadoku-api/features/identity/identity_service.go`.

## Account reads

`identity.NewReader` constructs the `ReadService` in
`services/tadoku-api/features/identity/identity_read_service.go`.
