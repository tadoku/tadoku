---
title: Feature flags
description: Rules for declaring boolean flags, evolving the public contract and managing provider state.
sidebar_position: 4
---

# Feature flags

Read this when you add a flag, change targeting or retire a flagged behavior.

## Declarations and defaults

Choose a behavior-preserving safe default.

## Public decision contract

Generated clients reject missing and additional keys, so adding or removing a
public decision breaks already-open clients. Before changing that shape, retire
incompatible consumers or keep a compatible endpoint while introducing a
versioned contract; elapsed time alone is not proof that old consumers are gone.

Remove managed API operations, generated clients and administration controls
together.

## Provider state and development ownership

A provider restart discards branch namespaces; rerun the owned provisioning
task to restore them. Do not repair a branch by changing canonical policy or
restarting shared services. See [Development environment](../develop/environment.md)
for the owner-scoped commands.

## Adding a flag

The application layer (`services/tadoku-api/app/`) evaluates the flag, then
gates the request itself or passes the decision to the feature. Features do not
evaluate flags. The `feature-flags` rule of gopolicy, which `tools/check` runs,
rejects any non-test file under `services/tadoku-api/features/` that imports
`internal/featureflags`.

Verify defaults, provider errors and tenant isolation through the actual API.
