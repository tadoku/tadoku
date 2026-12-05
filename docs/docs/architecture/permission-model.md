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

- Each feature defines the namespace of the objects it owns with
  `permissions.MustDefine` in `<feature>_permissions.go`, following
  `services/tadoku-api/features/authz/authz_permissions.go`.
- A reference to another feature's namespace is a name. Turn each name into a
  handle once, in a package-level variable, and build every check and
  relationship from handles.
- Exported helpers take typed IDs, so call sites never spell a namespace, permit
  or relation: `<Permit>Permission` returns a `permissions.Check` and
  `<Relation>Relationship` returns a `permissions.Relationship`.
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
- Prefer `AllowedEach` and `AllowedForEach` over a loop of single checks; they
  cost one query per rule level whatever the number of checks.
- Call `RevokeObject` from `app/` in the transaction that deletes the object.
- `Read` returns stored relationships without evaluating rules; use a check
  for anything that depends on rules.
