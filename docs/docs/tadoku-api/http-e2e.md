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
- `reset` runs `services/tadoku-api/internal/testpostgres/cleanup.sql`. Do not
  discover tables automatically or use `cascade` there.
- Cases load their starting data from their own SQL and relationship files;
  fixtures are not generated in Go.
- Do not insert test tenants in the shared development base or production
  database.

## HTTP golden cases

Each golden case runs SQL and relationship setup plus a signed HTTP request
through the production router and compares the complete response with its
golden.

### Case table

- Add a case by adding a descriptive table row and its request and golden files.
- Persistence assertions belong in repository tests.
- Cover each operation's response mapping, input handling, business rules and
  relevant boundaries.

### Relationship files

The harness replaces every stored relationship with the
[production baseline](./scenario-fixtures.md#production-baseline) and the rows
in `relationships.json`, so an absent file grants no roles.

### Regenerating goldens

To regenerate existing goldens intentionally, run `scripts/update-e2e-goldens.sh`.

## Authentication in E2Es

### Time in tests

- `TestMain` fixes `jwt.TimeFunc` at the signed fixtures' verification
  instant. Only a test whose tokens are signed at another time writes it, and
  it restores the fixture instant in cleanup.
- A test outside the golden and journey runners that needs fixed business time
  attaches a `timex.Clock` to its requests' contexts with `timex.WithClock`, or
  wraps them in `timex.TheWorld` (`atFixtureInstant` for the fixture instant).
  Before a `TheWorld` scope returns, release and await every in-flight request
  to a private router, on failure paths too; `theWorld` checks only the shared
  routers.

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
