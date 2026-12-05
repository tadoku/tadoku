---
title: Identity accounts and sessions
description: Tenant-owned accounts, password/session security, recovery and settings, account reads and the identity feature contracts.
---

# Identity accounts and sessions

Read this before changing account or session behavior, recovery or settings,
or a caller of the identity feature.

The feature lives in `services/tadoku-api/features/identity/`; its throttle
limits and windows are constants in `identity_service.go` there. Account
deletion is described in [Account deletion](./account-deletion.md), and
recovery and notice mail in [Retained email](./email.md).

## HTTP boundaries

Return URLs and mutation `Origin` headers must be on the app host allowlist,
`allowedURL` in `services/tadoku-api/features/identity/identity_values.go`.

The Oathkeeper session callback resolves the tenant only from the trusted
branch selection. Its caller must forward the complete Cookie header and that
selection; neither a frontend host nor another cookie may change the tenant.

A new identity path is unreachable from browsers until the gateway rules in
`k8s/dev/base/oathkeeper/rules.yaml` expose it.

## Accounts and passwords

The contract types the account `email` as a plain string, not `format: email`,
because responses carry the stored address, which may be an imported address
that is not RFC-valid.

Production must configure its own trusted ingress boundary in
`API_IDENTITY_TRUSTED_PROXY_CIDRS`. Without it, every client behind one proxy
shares that proxy's login, registration and recovery budgets.

Registration admission fails closed because it bounds the bcrypt work one
address can cause. Recovery admission charges known and unknown addresses
identically, so neither the answer nor the budget reveals whether an account
exists.

## Usable accounts

Usability is decided in `services/tadoku-api/features/identity/domain.go`, and
atomic guards in `services/tadoku-api/sql/identity/identity.sql` mirror it;
change them together.

Two statements apply other rules on purpose:

- Account reads, including the admin user list and user read, show active accounts of
  undeleted users, so a user locked for deletion stays listed until the job
  completes.
- Filing's account lock skips deleted and deletion-locked users in any
  account state, so an inactive account can be filed for deletion.

## Sessions and cookies

Each tenant has its own session cookie, and the service selects only the exact
name for its context tenant, so a branch cookie never authenticates on a
production host and renaming a foreign token cannot cross the tenant boundary.
Names and lifetimes are set in
`services/tadoku-api/features/identity/identity_service.go`.

## Account reads

`identity.NewReader` constructs the `ReadService` in
`services/tadoku-api/features/identity/identity_read_service.go`. Reads never
select password or token hashes.
