---
title: Contract and OpenAPI
description: The canonical Tadoku API OpenAPI contract, the documentation views built from it, its compatibility rules, request decoding and code generation.
sidebar_position: 3
---

# Contract and OpenAPI

Read this when you change the OpenAPI contract in
`services/tadoku-api/spec/openapi/`, a request or response shape, or generated
HTTP code.

## Canonical contract

- `services/tadoku-api/spec/openapi.yaml` is the one canonical contract. It is
  generated from the fragments in `services/tadoku-api/spec/openapi/`; edit the
  fragments, never `openapi.yaml`.
- Each operation records its documentation source (`x-tadoku-source`) and an
  `x-tadoku-exposure` (`public`, `internal` or `callback`) equal to its
  source's `exposure`, which decides whether the source's view is published.
  `docs/scripts/api-contract.test.mjs` checks both.
- Operation IDs and component names carry their source prefix to avoid
  collisions.

## Contract fragments

- Fragments are `root.yaml`, `components.yaml`, `paths/<source>[-<area>].yaml`
  and `schemas/<source>[-<area>].yaml`. List a new fragment in
  `scripts/generate-openapi.sh` in contract order, which is also the operation
  order of the documentation views; the script names the header each fragment
  needs.
- Keep each fragment at or under about 16 KB; split a larger one along its API
  areas.

## Documentation views

`x-tadoku-sources` in `root.yaml` defines the documentation views, which
`docs/scripts/api-contract.mjs` builds at documentation build time. They keep
the domain sections and URLs of the [API reference](../api/index.md); they are
views, not independent contracts.

## Compatibility

Every operation must preserve its documented inputs, outputs and business
behavior, including response status, headers, field shapes, nullability, empty
results, filtering, ordering and limits. Prove it with HTTP golden cases
against the production router, using real authentication, authorization and
persistence; see [HTTP golden cases](./http-e2e.md#http-golden-cases).

## Request decoding

- `services/tadoku-api/transport/http/request_body_limit.go` is the only
  wrapper around a request body. Do not add endpoint-specific middleware, replace request bodies, or add
  XML or form adapters to bypass the generated JSON decoder.
- Like the 401 and 503 from authentication, the 413 for an oversized body is a
  boundary response the contract does not document per operation.
- Bound every request payload with `maxLength` and `maxItems`.
- Handlers pass an absent optional body to the application as zero values
  instead of returning a literal 400 response, so the operation authorizes
  before feature validation rejects missing fields.
- The decoder ignores undeclared properties unless the contract sets
  `additionalProperties: false`, so removing a field stays compatible with
  clients that still send it.

## Code generation

After changing a contract fragment, run `./scripts/generate-openapi.sh` from
the repository root, then `pnpm api:generate` in `docs/` and
`pnpm --filter api-client generate` in `frontend/` (see
[frontend API client](../frontend/api-client.md)). CI fails if any output is
stale. Read the oapi-codegen version from `tools/oapi-codegen/go.mod`; the
generated file header does not carry it.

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
  the client; see [Import boundaries](./import-boundaries.md). Features depend
  on an interface the adapter implements, never on generated types.
