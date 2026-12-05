---
title: HTTP end-to-end tests
description: How Tadoku API HTTP golden cases are laid out, seeded, compared and regenerated, and how E2Es authenticate with real JWTs, PostgreSQL permission relationships and local identity accounts.
sidebar_position: 6
---

# HTTP end-to-end tests

Read this when you add or change an operation's HTTP golden cases, fixture
tokens or relationships, or anything that touches the shared identity fixtures.
The general test principles are in [Testing](./testing.md).

## HTTP E2E suite

- Application routers and worker journeys use the restricted `AppPool`.
  Fixture reset and verification SQL use the owner `Pool`; an owner-pool
  application router would bypass the policies the suite must exercise.
- `reset` runs `services/tadoku-api/internal/testpostgres/cleanup.sql`; add
  newly tested mutable tables to that one file. Do not discover tables
  automatically or use `cascade`.
- Cases load their starting data from their own SQL and relationship files;
  fixtures are not generated in Go.
- Lifecycle tests stay focused on startup and shutdown; keep endpoint
  assertions out of them.
- Do not insert test tenants in the shared development base or production
  database.

## HTTP golden cases

Each golden case runs SQL and relationship setup plus a signed HTTP request
through the production router and compares the complete response with its
golden.

### Case table

- Each operation's HTTP tests use one explicit Go golden-case table. Do not add
  separate generated-ID, persistence-readback or hand-decoded response tests
  beside it; persistence assertions belong in repository tests.
- Add a case by adding a descriptive table row and its request and golden files.
- Cover each operation's response mapping, input handling, business rules and
  relevant boundaries.

### Relationship files

The harness replaces every stored relationship with the
[production baseline](./scenario-fixtures.md#production-baseline) and the rows
in `relationships.json`, so an absent file grants no roles.

### Comparison

- Never rewrite SQL inside a test connector or rewrite response fields. The one
  exception is a scenario case's [tenant alias](./scenario-fixtures.md#golden-cases-and-journeys-as-scenarios).

### Regenerating goldens

To regenerate existing goldens intentionally, run `scripts/update-e2e-goldens.sh`.

Review every rewritten path and the complete Git diff before explaining the
change.

## Authentication in E2Es

- Endpoint E2Es run through the production JWT and ban middleware and the real
  permission checker on the restricted `AppPool`. Never substitute passthrough
  middleware, inject an identity or administrator claim, or install an
  always-allow permission checker.
- Keep the full invalid-credential, role, ban and permission-store matrix at
  the shared middleware boundary instead of repeating it for every endpoint.
  No test endpoint is added to production.

### Time in tests

- `TestMain` fixes `jwt.TimeFunc` at the signed fixtures' verification
  instant. Only a test whose tokens are signed at another time writes it, and
  it restores the fixture instant in cleanup.
- A test outside the golden and journey runners that needs fixed business time
  attaches a `timex.Clock` to its requests' contexts with `timex.WithClock`, or
  wraps them in `timex.TheWorld` (`atFixtureInstant` for the fixture instant).
  Before a `TheWorld` scope returns, release and await
  every in-flight request, on failure paths too.
- Tests that use `timex.TheWorld`, `uuid.SetRand` or `jwt.TimeFunc`, and
  their parents, must not call `t.Parallel`.

Latency-padding checks with `testing/synctest` test timer policy only: keep the
real router, restricted role, admission store and transactional writes, and
keep the real-clock minimum-delay and cost-12 password checks. Create and close
bubble clients and pools inside the bubble, use synchronous Valkey
(`DisableAutoPipelining`), close the local JWKS server before measuring timers,
and never reuse HTTP keep-alive connections across bubbles.

### Signing a new fixture token

When a scenario needs different JWT claims, sign a new token with
`node tools/e2e/sign-fixture-token.mjs`.

- Review the JWKS diff, and paste the printed token into the new `request.http`.
- Never use production signing keys or tokens in fixtures.

## Local account fixtures

`services/tadoku-api/e2e/testdata/accounts.sql` seeds the fixed account cast.
Golden-case resets load the case `setup.sql` before the cast and the resolved
`finalize.sql` after it.
