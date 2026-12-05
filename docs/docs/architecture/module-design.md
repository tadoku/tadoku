---
title: Module design
description: How to prefer deep modules, hide implementation decisions, preserve meaningful boundaries, review the knowledge an interface requires of its callers and split a file over the size limit, and why a new Tadoku API application package needs the maintainer's approval.
---

# Module design

Read this when you design or review a module boundary, public interface or
shared abstraction in backend or frontend code, or before you add a package
under `services/tadoku-api/app/`.

Prefer **deep modules**: a small, coherent interface that hides meaningful
implementation complexity. A module can be a package, service, component or
hook. Its interface includes not only signatures and props, but also the
ordering, error handling and assumptions a caller must know to use it correctly.
Judge depth by the burden on callers, not lines of code, file count or call-stack
depth. This follows John Ousterhout's
[A Philosophy of Software Design](https://web.stanford.edu/~ouster/cgi-bin/aposd.php)
and his discussion of
[information hiding](https://web.stanford.edu/~ouster/CS349W/lectures/abstraction.html).

## Put knowledge with its owner

- Expose the operation the caller needs, with domain inputs and results. Keep
  the owner's validation, normalization and internal sequencing behind that
  operation. Avoid requiring callers to run a separate validation method before
  invoking a write that accepts unchecked state.
- Keep decisions likely to change together inside one owner: storage mapping,
  cache keys and invalidation, provider adaptation or an interaction's mechanics.
  A change to an internal representation should not require coordinated edits
  across its consumers.
- Supply sensible defaults for ordinary use. Expose an option when callers
  have a real choice to make, not to move an unresolved implementation decision
  into every call site.
- Extract a helper or component when its name and contract let a reader skip
  its implementation. Keep related steps together when splitting them would
  require following several calls to understand the same responsibility.
- Keep shared APIs to current needs. A general operation can simplify several
  existing callers; speculative extension points and configuration add to the
  interface before they hide any useful work. The core logic of a
  [cross-cutting concern](./cross-cutting-concerns.md#rules) is the exception:
  it provides the complete set of building blocks for its domain.

## Preserve meaningful boundaries

A short function can enforce an important policy or translate between two
contracts. Retain it when it isolates authorization, a provider, a transaction
scope or a stable product convention. A pass-through is a review signal, not
an automatic reason to remove a layer. Do not add forwarding layers solely
for symmetry, hypothetical reuse or mocking.

Depth does not justify a module with unrelated responsibilities. Keep a
cohesive owner, use private helpers where they improve understanding, and
preserve the existing dependency and security rules.

| Area | Hide inside the owner | Keep explicit at the caller |
| --- | --- | --- |
| Backend feature | Feature validation, IDs and stored-state construction, and related row updates | Application actor authorization, composition of independent features and cross-feature locks and transactions |
| Repository or provider adapter | Generated row types, wire formats and provider-specific error translation | Domain inputs, results and meaningful failures |
| Frontend data hook | Requests, response parsing, query keys and invalidation inherent to its mutation | Screen navigation, messages and other product effects |
| UI control | Interaction mechanics, accessible structure and visual defaults | Application data, permissions and callbacks |

Keep [actor authorization](./authorization.md) in the application. Screens
own product effects under [Paper composition](../frontend/paper-composition.md)
without knowing the data hook's cache representation. A concern that many
features use follows [Cross-cutting concerns](./cross-cutting-concerns.md).

## Review a boundary through its callers

Trace a real caller through the operation before deciding to add, split or
combine a module. A boundary earns its place when it removes knowledge callers
would otherwise repeat, such as storage fields, cache keys, provider details or
a required sequence, or when it enforces a policy or translation that would be
lost without it. Do not use quotas for function size or exported methods as a
substitute for this review.

## Tadoku API application packages

A new package under `services/tadoku-api/app/` is a major architectural
decision. The directory lists the current packages; see
[Code ownership](../tadoku-api/index.md#code-ownership) for the API and worker
applications.

- Agents never create one on their own. If you think one is needed, stop and
  ask the maintainer, and write no code for it until they explicitly approve
  it.
- When the API application and the worker both seem to need the same code,
  keep request handling in `app/api` and job execution in `app/worker` rather
  than adding a shared application package. A business decision belongs to the
  feature that owns it, and pure rules used by several features to a
  [shared domain package](../tadoku-api/conventions.md#shared-domain-packages).

## Services in a Tadoku API feature

A feature normally exposes one service. Add another service in the same
feature package only when a caller needs a disjoint part of the feature with
fewer dependencies than the main service, such as a read-only contract or work
the worker runs. Build it from the feature's repository rather than making the
main service's dependencies optional for that caller. The feature still owns
the business decisions either way.

## Splitting a long file

`./tools/ci/check_file_sizes.sh` fails when a handwritten file is over 20,000
bytes, because agents and reviewers read a file whole. Its failure message says
how to split each kind of file. The limit prompts a split; it does not choose
the boundary: split along responsibilities the file already has, keep its
interface, and keep each operation readable in one place.
