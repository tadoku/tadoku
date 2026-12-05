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

- Cases load their starting data from their own SQL and relationship files,
  never from Go helpers or constants.
- `reset` runs `services/tadoku-api/internal/testpostgres/cleanup.sql`. Do not
  discover tables automatically or use `cascade` there.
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

### Time in tests

- Only a test whose tokens are signed at another time than the fixtures calls
  `withJWTTime`.
- A test outside the golden and journey runners that needs fixed business time
  attaches a `timex.Clock` to its requests' contexts with `timex.WithClock`, or
  wraps them in `timex.TheWorld` (`atFixtureInstant` for the fixture instant).
  Before a `TheWorld` scope returns, release and await every in-flight request
  to a private router, on failure paths too; `theWorld` checks only the shared
  routers.
- Keep a real-clock minimum-delay check and cost-12 password checks beside each
  `testing/synctest` latency check.

### Signing a new fixture token

When a scenario needs different JWT claims, sign a new token with
`node tools/e2e/sign-fixture-token.mjs`.

- Review the JWKS diff, and paste the printed token into the new `request.http`.
- Never use production signing keys or tokens in fixtures.

## Local account fixtures

`services/tadoku-api/e2e/testdata/accounts.sql` seeds the fixed account cast.
Golden-case resets load the case `setup.sql` before the cast and the resolved
`finalize.sql` after it.
