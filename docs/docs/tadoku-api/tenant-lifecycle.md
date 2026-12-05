---
title: Tenant lifecycle command
description: The tadoku-tenant command that provisions, tears down and overrides test tenants, grants branch administrators, seeds and verifies development accounts, inspects teardown and manages email access tokens, and the operational rules for running it.
sidebar_position: 9.2
---

# Tenant lifecycle command

`tadoku-tenant --help` lists the subcommands and `TENANT_*` settings of
`services/tadoku-api/cmd/tadoku-tenant`.

```sh
bazel run //services/tadoku-api/cmd/tadoku-tenant -- provision \
  --tenant tadoku/branch-0123abcd --flipt-features k8s/dev/base/flipt/features.yaml
```

## Email access tokens

Run `tadoku-tenant access-token` attached to a cluster shell with the intended
database credentials; never create tokens through a Kubernetes Job, redirected
log, CI step or API. Store the printed token privately; it cannot be recovered.

```sh
tadoku-tenant access-token create --tenant tadoku/branch-0123abcd \
  --scope email:read --name email-debug --expires-in 24h
```

Only a development deployment may set `TENANT_PRODUCTION=false`.
