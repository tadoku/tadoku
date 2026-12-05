---
title: Feature flags
description: Rules for declaring boolean flags, evaluating tenant-scoped decisions, evolving the public contract and managing provider state.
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

Remove a release check and its obsolete product path only after the replacement
behavior is verified. Remove managed API operations, generated clients and
administration controls together; retire older callers before removing their
gateway permissions or provider state.

## Provider state and development ownership

A provider restart discards branch namespaces; rerun the owned provisioning
task to restore them. Do not repair a branch by changing canonical policy or
restarting shared services. See [Development environment](../develop/environment.md)
for the owner-scoped commands.

## Adding a flag

Verify defaults, provider errors and tenant isolation through the actual API.
Provider-protocol fixtures are simulations; record that boundary separately
from real-provider and browser verification.
