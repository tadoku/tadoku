---
title: Contract and OpenAPI
description: The canonical Tadoku API OpenAPI contract, the documentation views built from it, its compatibility rules, request decoding and code generation.
sidebar_position: 3
---

# Contract and OpenAPI

## Canonical contract

- Each operation records its documentation source (`x-tadoku-source`) and an
  `x-tadoku-exposure` (`public`, `internal` or `callback`) equal to its
  source's `exposure`, which decides whether the source's view is published.
  `docs/scripts/api-contract.test.mjs` checks both.
- Operation IDs and component names carry their source prefix to avoid
  collisions.

## Compatibility

`tools/ci/check_api_compat.sh` rejects contract changes that break an
operation's documented inputs and outputs. Behavior the contract does not
describe, such as empty results, filtering, ordering and limits, must stay the
same too. Prove it with HTTP golden cases
against the production router, using real authentication, authorization and
persistence; see [HTTP golden cases](./http-e2e.md#http-golden-cases).

## Public API and OAuth contracts

`/api/v1` and the OAuth endpoints have their own documents, outside the
canonical contract; see [OAuth and the public API](../architecture/oauth.md).
The documentation publishes `/api/v1` as its own reference, `v1View` in
`docs/scripts/api-contract.mjs`, with a table of each operation's scopes.
`./scripts/generate-openapi.sh` bundles `services/tadoku-api/spec/v1/openapi.yaml`
from the fragments beside it, and `tools/ci/check_api_compat.sh` checks it
under its own `api-v1-breaking` label instead of `api-breaking`.

## Request decoding

- Like the 401 and 503 from authentication, the 413 for an oversized body is a
  boundary response the contract does not document per operation. So is the
  400 for a path, query or JSON body with a NUL character or invalid UTF-8,
  which PostgreSQL text cannot hold (`withStorableText` in `transport/http/`).
- Bound every request payload with `maxLength` and `maxItems`. Enums, UUIDs and
  dates need neither. `services/tadoku-api/spec/unbounded-request-fields.txt`
  lists the fields that predate the check and only shrinks.
- The decoder ignores undeclared properties unless the contract sets
  `additionalProperties: false`, so removing a field stays compatible with
  clients that still send it.

## Code generation

Declare a response `format` only if every stored value satisfies it, such as an
account's stored email; otherwise omit it and map the value to its wire form in
the handler, so writing the response cannot reject a stored value.

## Calling another service

When Tadoku API calls another service in this repository over HTTP, the
serving service owns the contract and Tadoku API generates a client from it.

- The spec lives with the serving service, at
  `services/<service>/spec/openapi.yaml`. It is not part of the canonical
  Tadoku API contract or its documentation views.
- A client codegen config in `services/tadoku-api/spec/`, named
  `<name>-client-codegen.yaml`, sets `package: <name>` and generates
  `models` and `client` only. `./scripts/generate-openapi.sh` maps each config
  to its spec.
- The script writes the client to
  `services/tadoku-api/generated/openapi/<name>/`, and CI fails when it is
  stale. Change the serving service's spec, then regenerate; the serving
  service regenerates its own side in the same pull request.
- Only the service's adapter in `services/tadoku-api/infra/<name>/` imports
  the generated client. Bazel `visibility` enforces this. The generated library
  in `services/tadoku-api/generated/openapi/emailrender/BUILD.bazel` is visible
  only to `//services/tadoku-api/infra/emailrender:__pkg__`. `.depolicy.yaml`
  does not narrow the import to the adapter. It denies the import to features
  and `app/`, but its `infrastructure` policy allows every infrastructure
  package, and broader policies such as `transport` and `construction` allow
  it too. Features depend on an interface the adapter implements, with one
  exception. The email service takes `*emailrender.Renderer` directly. No
  feature depends on generated client types.
