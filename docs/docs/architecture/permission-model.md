---
title: Permission model
description: How a Tadoku API feature defines its permission namespace and handles, how relationships are stored, and the building blocks for checks, writes, cleanup and reads.
---

# Permission model

Read this when you define a feature's permissions, write or read its
relationships, or check a permit.

## Building blocks

- Call `RevokeObject` from `app/` in the transaction that deletes the object.
- `Read` returns stored relationships without evaluating rules; use a check
  for anything that depends on rules.
