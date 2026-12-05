---
title: Tenant lifecycle command
description: The tadoku-tenant command that provisions, tears down and overrides test tenants, seeds development accounts, inspects teardown and manages email access tokens, and the operational rules for running it.
sidebar_position: 9.2
---

# Tenant lifecycle command

Read this when you change tenant provisioning, teardown or worker overrides, or
run `tadoku-tenant` yourself.

`services/tadoku-api/cmd/tadoku-tenant` takes full test tenant keys and refuses
`tadoku/prod`; its subcommands and `TENANT_*` settings are defined there, with
the lifecycle rules in `services/tadoku-api/app/tenantlifecycle/`.

```sh
bazel run //services/tadoku-api/cmd/tadoku-tenant -- provision \
  --tenant tadoku/branch-0123abcd --flipt-features k8s/dev/base/flipt/features.yaml
```

Production branch Jobs run it as the `tadoku_tenant_lifecycle` role, and
development uses the registry owner. Point `TENANT_FLIPT_MANAGEMENT_URL` at the
direct provisioning-authorized Flipt endpoint, not the API's restricted
service-token route. Commands sharing a tenant must be serialized by the
caller's route lease.

## Development accounts and cleanup inspection

The development hook runs `development-accounts` before fixture seeding, and
`scripts/dev/seed-db.sh` runs `canonical-development-accounts` for
`tadoku/prod`; see [Seed data](../develop/development-data.md#seed-data). After
teardown, `tadoku-tenant inspect --tenant <key>` prints `"exists":false`.

## Email access tokens

Run `tadoku-tenant access-token` attached to a cluster shell with the intended
database credentials; never create tokens through a Kubernetes Job, redirected
log, CI step or API. Store the printed token privately; it cannot be recovered.
Name, scope, lifetime and per-tenant limits are set in
`services/tadoku-api/features/authz/tokens/tokens_service.go`.

```sh
tadoku-tenant access-token create --tenant tadoku/branch-0123abcd \
  --scope email:read --name email-debug --expires-in 24h
```

Only a development deployment may set `TENANT_PRODUCTION=false`. Token format
and use are in
[Email access tokens](../architecture/authorization.md#email-access-tokens).
