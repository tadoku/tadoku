---
title: Identity gateway configuration
description: Callback bearer injection, safe Oathkeeper logging, private frontend session reads and production gateway verification.
---

# Identity gateway configuration

Read this when changing Oathkeeper's identity callback or the frontends' private
session route. The development base and
the production GitOps repository must retain the same callback contract.

The internal identity session entry uses anonymous authentication so the API
can admit banned accounts to session and logout operations without the shared
ban gate.

The callback's bearer credential reaches Oathkeeper through an environment
variable expanded by Kubernetes, because Oathkeeper does not expand templates in
`additional_headers`. Info and debug startup logs would expose it, so Oathkeeper
stays at `log.level: warn` with `leak_sensitive_values: false`; errors and
denied-request warnings remain available.

Run `node k8s/dev/base/e2e/identity-session.cjs <evidence-directory>
[gitops-checkout]` to check the configuration and logging of the pinned images.
It does not prove sessions, ban admission, trusted routing or tenant isolation;
those need the branch journey.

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
