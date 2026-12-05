---
title: Module design
description: How to hide implementation decisions, preserve meaningful boundaries and split a file over the size limit, and why a new Tadoku API application package needs the maintainer's approval.
---

# Module design

Read this when you design or review a module boundary, public interface or
shared abstraction in backend or frontend code, or before you add a package
under `services/tadoku-api/app/`.

## Put knowledge with its owner

- Expose the operation the caller needs, with domain inputs and results. Keep
  the owner's validation, normalization and internal sequencing behind that
  operation.

## Preserve meaningful boundaries

A pass-through is a review signal, not an automatic reason to remove a layer.

| Area | Hide inside the owner | Keep explicit at the caller |
| --- | --- | --- |
| Backend feature | Feature validation, IDs and stored-state construction, and related row updates | Application actor authorization, composition of independent features and cross-feature locks and transactions |
| Frontend data hook | Requests, response parsing, query keys and invalidation inherent to its mutation | Screen navigation, messages and other product effects |
| UI control | Interaction mechanics, accessible structure and visual defaults | Application data, permissions and callbacks |

Keep [actor authorization](./authorization.md) in the application. Screens
own product effects under [Paper composition](../frontend/paper-composition.md)
without knowing the data hook's cache representation. A concern that many
features use follows [Cross-cutting concerns](./cross-cutting-concerns.md).

## Tadoku API application packages

A new package under `services/tadoku-api/app/` is a major architectural
decision. The directory lists the current packages; see
[Code ownership](../tadoku-api/index.md#code-ownership) for the API and worker
applications.

- Agents never create one on their own. If you think one is needed, stop and
  ask the maintainer, and write no code for it until they explicitly approve
  it.

## Services in a Tadoku API feature

Build a second service from the feature's repository rather than making the
main service's dependencies optional for that caller. The feature still owns
the business decisions either way.
