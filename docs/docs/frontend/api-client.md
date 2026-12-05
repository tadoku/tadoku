---
title: Tadoku API client
description: The frontend client generated from the Tadoku API contract, what its response validators check, how applications call it, its exceptions, and how to regenerate and verify it.
---

# Tadoku API client

Read this when frontend code calls Tadoku API, or after you change the API contract.

`frontend/packages/api-client` is generated from
`services/tadoku-api/spec/openapi.yaml`. Every frontend calls Tadoku API through
it. Do not write a request URL, request or response type, or response schema for
a Tadoku API operation by hand.

## Regenerate and verify

After changing the contract and running `./scripts/generate-openapi.sh`, run the
package's `generate` script and commit the complete output; never edit
`src/generated/` by hand. Generation needs Node 22.18 or later.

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
instance. Thin adapters own base URLs, cookie and branch forwarding, `Origin`,
credentials, caching and timeouts: `frontend/apps/authv2/src/lib/identity.ts`,
the `*.server.ts` modules in `frontend/apps/webv3/src/lib/` and
`frontend/packages/ui/api.ts`.

An application declares `zod` only when its own code uses it. Webv3's Vite server
build keeps `zod` in `ssr.noExternal`, so generated validators resolve their
package's runtime dependency instead of the application's.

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
