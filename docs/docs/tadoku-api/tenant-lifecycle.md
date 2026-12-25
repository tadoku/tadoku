---
title: Tenant lifecycle command
description: The tadoku-tenant command that provisions, tears down and overrides test tenants, grants branch administrators, seeds and verifies development accounts, inspects teardown, manages email access tokens and issues development OAuth access tokens, and the operational rules for running it.
sidebar_position: 9.2
---

# Tenant lifecycle command

`tadoku-tenant --help` lists the subcommands and `TENANT_*` settings of
`services/tadoku-api/cmd/tadoku-tenant`.

```sh
bazel run //services/tadoku-api/cmd/tadoku-tenant -- provision \
  --tenant tadoku/branch-0123abcd --flipt-features "$(git rev-parse --show-toplevel)/k8s/dev/base/flipt/features.yaml"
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

## Development OAuth access tokens

`tadoku-tenant oauth-token issue` issues an OAuth access token for an existing
user. It refuses `TENANT_PRODUCTION=true` and every database host but the
development database service and loopback. It prints the
one-hour token, its ID and its app's ID as JSON; pass the app ID to `--app` to
issue another token for the same app. `oauth-token revoke --id <token ID>` ends
the token's grant and every token in it. Both write an audit entry.

```sh
tadoku-tenant oauth-token issue --tenant tadoku/branch-0123abcd \
  --user <user ID> --scope logs:read --scope logs:write
```
