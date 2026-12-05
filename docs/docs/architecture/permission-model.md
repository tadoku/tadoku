---
title: Permission model
description: How a Tadoku API feature defines its permission namespace and handles, how relationships are stored, and the building blocks for checks, writes, cleanup and reads.
---

# Permission model

Read this when you define a feature's permissions, write or read its
relationships, or check a permit.

The model follows
[Zanzibar](https://research.google/pubs/zanzibar-googles-consistent-global-authorization-system/):
relation tuples are tenant-owned rows, checked by the core logic in
`services/tadoku-api/internal/permissions/`, whose Go doc describes each rule,
handle, filter and building block. The `app` namespace and its roles are in
[Authentication and authorization](./authorization.md#permission-model).

## Namespaces and handles

- To add a namespace, add it to the list in
  `services/tadoku-api/app/permissionmodel/permissionmodel.go`; its test
  rejects a wrong reference across namespaces.

## Building blocks

Use `Checker` (`services/tadoku-api/internal/permissions/checker.go`) for checks
and `Relationships` (`services/tadoku-api/internal/permissions/relationships.go`)
for writes, cleanup and reads. Each runs in the context tenant, joins the
context's transaction and fails closed.

- `AllowedFor` and `AllowedForEach` read no request identity and never
  authorize the actor; see
  [Checks in application operations](./authorization.md#checks-in-application-operations).
- Call `RevokeObject` from `app/` in the transaction that deletes the object.
- `Read` returns stored relationships without evaluating rules; use a check
  for anything that depends on rules.
