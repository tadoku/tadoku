---
title: Cross-cutting concerns
description: How Tadoku API divides a concern that many features use into core logic, state, vocabulary and enforcement, where each part lives, and how to add a feature's entries or a new concern.
---

# Cross-cutting concerns

Read this when a feature uses a concern that many features share, or when you
design a new one.

A cross-cutting concern is behavior that many features need and none should
build again. `.depolicy.yaml` lists its four parts and where each lives.

## Rules

- **Queries on a table live only in the repository of the feature that owns
  it,** or in an owner-only application such as `app/tenantlifecycle`.
  `internal/` and `infra/` hold no table queries.
- **Core logic provides the complete set of building blocks for its domain,**
  so features compose them instead of extending it. Its options and
  configuration still follow current needs.
- **`app/` enforces inside the transaction of the write it follows.** Features
  return values for it to act on, such as jobs to enqueue.

Feature-flag vocabulary is the exception: it is declared centrally, as
[Adding a flag](./feature-flags.md#adding-a-flag) describes.

## Add a feature's entries

1. Declare the entries in the feature, or in `domain/<concept>` when another
   feature consumes them.
2. Enforce them in `app/`: checks in the operation, writes inside its
   transaction.
3. Register them where the concern's page says.

## Design a new concern

Give each part its home from the table. When the only logic is the state's own
protocol, there is no core logic package.
