---
title: Identity gateway configuration
description: The identity callback contract shared with production and how to change the production gateway.
---

# Identity gateway configuration

Read this when changing Oathkeeper's identity callback or the frontends' private
session route. The development base and
the production GitOps repository must retain the same callback contract.

## Production

Change production gateway rules only through a reviewed GitOps pull request,
merged through the normal compare-and-swap process and reconciled by Argo CD.
After reconciliation, run `scripts/ops/verify-identity-gateway`; its `--help`
lists the checks.
