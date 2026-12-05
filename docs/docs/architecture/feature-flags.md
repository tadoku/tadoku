---
title: Feature flags
description: Rules for declaring boolean flags, evaluating tenant-scoped decisions, evolving the public contract and managing provider state.
sidebar_position: 4
---

# Feature flags

Read this when you add a flag, change targeting or retire a flagged behavior.

## Declarations and defaults

Declare flag vocabulary centrally in `feature-flags.contract.json`,
`services/tadoku-api/internal/featureflags/registry.go` and
`frontend/apps/webv2/app/feature-flags/registry.ts`; contract tests beside the
registries keep them consistent. Choose a behavior-preserving safe default, and
evaluate through the application layer.

## Evaluation and tenancy

`services/tadoku-api/internal/featureflags/` evaluates decisions and
`services/tadoku-api/infra/flipt/` resolves the verified tenant and validates
snapshots; their tests pin the rules. A missing tenant never falls back to
canonical state.

## Public decision contract

Generated clients reject missing and additional keys, so adding or removing a
public decision breaks already-open clients. Before changing that shape, retire
incompatible consumers or keep a compatible endpoint while introducing a
versioned contract; elapsed time alone is not proof that old consumers are gone.

Remove a release check and its obsolete product path only after the replacement
behavior is verified. Remove managed API operations, generated clients and
administration controls together; retire older callers before removing their
gateway permissions or provider state.

## Provider state and development ownership

Keep new rollout policy in `k8s/dev/base/flipt/features.yaml` disabled unless
its release is explicitly authorized. Targeting
changes belong in the authorized Flipt operator interface; Tadoku API has no
management endpoint.

Branch provisioning uses the provider's namespace mapping; it does not copy
another tenant's members or revisions, and management requests do not write
canonical Git-backed policy.

The test environment is memory-only. A provider restart discards its namespaces;
rerun the owned provisioning task to restore them. Teardown deletes only the
owned namespace. Do not repair a branch by changing canonical policy or restarting
shared services. See [Development environment](../develop/environment.md) for the
owner-scoped commands.

## Adding a flag

Update declarations, typed public mappings and schema fragments together, then
regenerate as [API contract](../tadoku-api/contract.md) and
[Frontend API client](../frontend/api-client.md) describe.

Verify defaults, provider errors and tenant isolation through the actual API.
Provider-protocol fixtures are simulations; record that boundary separately
from real-provider and browser verification.
