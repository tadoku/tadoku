---
title: Tadoku API client
description: The frontend client generated from the Tadoku API contract, what its response validators check, how applications call it and its exceptions.
---

# Tadoku API client

Read this when frontend code calls Tadoku API, or after you change the API contract.

`frontend/packages/api-client` is generated from
`services/tadoku-api/spec/openapi.yaml`. Do not write a request URL, request or
response type, or response schema for a Tadoku API operation by hand.

## What a response must satisfy

- The contract is the only source of validation rules. When the API's real
  answers differ from it, fix the contract in `services/tadoku-api/spec/openapi/`;
  never patch it in the generator configuration. The four string formats that
  follow Go rather than Zod's defaults live in `openapi-ts.config.mjs`, with Go's
  verdicts in `frontend/packages/api-client/test/formats.json`.
- Validation does not transform data: a call returns the JSON as sent. Use only
  the properties the types declare.
- Operations do not validate error bodies. Code that reads one parses it with the
  operation's error validator from `src/generated/zod.gen.ts`. Many documented
  JSON errors arrive without a body, so callers fall back to the status.

## Call the client

Pass `baseUrl` on every call: the client has no default server. Pass `headers` as
a plain object: operations with a JSON body spread it, which drops a `Headers`
instance.

Some contract properties are optional only because request bodies or drafts share
the schema. Where a screen needs one, its adapter fails like a malformed answer
when it is missing: webv2 uses `requireFields()` in `frontend/packages/ui/api.ts`,
and webv3's server modules check the field before returning data.

## Exceptions

- The log export, `GET /immersion/logs/export`, is a download link that the
  browser navigates to.
- Form validation and error messages belong to each form.
- Manual Playwright journeys read API responses directly to drive and check
  flows.
