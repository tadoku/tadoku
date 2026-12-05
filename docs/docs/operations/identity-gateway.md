---
title: Identity gateway configuration
description: The identity callback contract shared with production and how to verify the production gateway after a change.
---

# Identity gateway configuration

Read this when changing Oathkeeper's identity callback or the frontends' private
session route. The development base and
the production GitOps repository must retain the same callback contract.

## Production

Change production gateway rules only through a reviewed GitOps pull request,
merged through the normal compare-and-swap process and reconciled by Argo CD.
After reconciliation, verify:

- guest and authenticated `GET /identity/session` through public and private
  routes;
- the callback with its correct bearer, and `401` without it;
- cookie-bearing mutations, and session and logout access for banned accounts;
- unrelated cookies, canonical and branch cookies together, and the trusted
  tenant.

Verify logs without exposing the credential. Authenticated checks need an
authorized production session; without one, report them as unverified.
