---
title: User journeys
description: How Tadoku API user journeys chain real requests against one reset or their own scenario tenants to prove the important user flows, and how steps, cast members, time and goldens work.
sidebar_position: 7
---

# User journeys

Read this when you add or change a journey step in `services/tadoku-api/e2e/`
or its fixtures under `services/tadoku-api/e2e/testdata/journeys/`. The general
test principles are in [Testing](./testing.md), and single-request golden cases
are in [HTTP end-to-end tests](./http-e2e.md).

A user journey chains requests against one reset, so every state after its
first step comes from the API itself: write and read paths must agree without a
handwritten seed between them, business time can move between steps, and one
user can observe another's writes. Journeys keep the functionality users expect
working, so cover every important user journey in the application.

Journeys are grouped by domain in `services/tadoku-api/e2e/`, one explicit Go
step table per journey passed to `runJourney` or `runScenarioJourney`. Put a
journey in the `*_journeys_test.go` file for its domain;
`rg -l 'run(Scenario)?Journey' services/tadoku-api/e2e` finds the files that
run journeys.

Journeys keep dependent steps in one scenario and run the production API router
and, where needed, the worker application in process. Fixtures live under
`e2e/testdata/journeys/`:

```text
e2e/testdata/journeys/
  cast.json                  # cast member -> bearer token
  relationships.json         # cast roles, seeded for every journey
  <Journey>/
    setup.sql                # optional, journey-specific
    relationships.json       # optional, journey-specific
    01_<step>/
      request.http           # no Authorization header
      golden.http
    02_<step>/
      verify.sql             # one ordered query over deterministic columns
      verify.json
```

### Steps

- Steps are numbered by their position in the table, so a step's directory is
  `<NN>_<name>`, and names match `[a-z0-9_]+`. Each step is exactly one of a
  request, verify, Valkey snapshot or job step.
- A request step names the cast member that sends `request.http`; the runner
  injects that member's token, and `none` sends no credentials. Do not embed
  tokens in journey `request.http` files.
- An identity step that needs a signed-in account sends a synthetic
  `Cookie: tadoku_session=…` in `request.http`. The journey's `setup.sql` seeds
  the session with the cookie value's SHA-256 hex digest and a `-- Test safety:`
  comment naming the raw value.
- A request step's optional `others` map replays the same request as other
  members before the primary request and checks only their status. Add replays
  only where they add information: identities that must be rejected on
  mutating steps, `banned` included, and a second user only to observe limited
  visibility of a resource.
- Replays must not legitimately mutate state, so an identity that is supposed to
  succeed at a write gets its own step.
- A verify step runs `verify.sql`, aggregates the rows into one JSON array in
  query order and compares the indented result with `verify.json`. Reserve
  verify steps for effects no endpoint exposes, such as soft deletes, job
  rows and audit entries; API-observable persistence belongs in the next
  request or a repository test.
- Verify queries end with `order by` and select only application-supplied
  columns; database-defaulted IDs and `now()` timestamps are not deterministic.
- A `run_worker` job step has no fixture directory and fails when no eligible
  job is queued. It starts the worker against the journey's disposable
  database, waits until every job eligible for the base worker, or with `forTenant` only
  that tenant's, has completed, including jobs those jobs enqueue,
  and stops it before the next step. The worker runs with the journey's
  context, so its jobs read the journey's clock and UUID stream.
  Tenants overridden for `tadoku-worker` remain pending. A `run_branch_worker`
  job step requires `forTenant` with a parsed non-production key and completes
  only that tenant's jobs.
- A Valkey snapshot step uses `valkey: "<name>"` and a directory containing only
  `verify.json`. It checks ownership of the suite's leased Valkey database,
  scans the leaderboard, identity and profile key patterns that a reset clears,
  removes duplicate scan results and compares the sorted names with the
  golden. Snapshots include tenant prefixes and cache markers; they exclude
  the lease key.

### Reset and time

- A journey passed to `runScenarioJourney` seeds the same files into its own
  tenants instead of a reset and runs in parallel with other scenarios. Its
  requests, verify queries, Valkey snapshots and worker steps are confined to
  those tenants, and goldens name them by role;
  [Scenario fixtures](./scenario-fixtures.md#golden-cases-and-journeys-as-scenarios)
  describes the contract. The rest of this section is the serial runner.
- The runner resets PostgreSQL and Valkey once per journey: cleanup, then the
  optional shared `journeys/setup.sql`, the journey's own `setup.sql` and the
  account cast, then the shared and the journey's own `relationships.json`, as
  [Relationship files](./http-e2e.md#relationship-files) describes. There are
  no per-step seeds and no resets between steps. A journey may seed an external
  cache or install a fault, such as a failing trigger, after reset; it removes
  a fault in cleanup.
- The JWT clock stays at the suite's fixture instant. Each journey owns one
  `timex.Clock` and one UUID stream, attached to the context of every request,
  replay and worker step. A step's `at`, by default the fixture instant, sets
  the clock before the step runs.
- The stream follows a fixed seed. A journey whose goldens name specific
  generated IDs passes its own bytes to `runJourneyWithSetup` or
  `runScenarioJourney`.
- The runner stops at the first failing step. Unknown entries in a journey or
  step directory fail the journey.

### Cast

- Cast members are the keys of `cast.json` plus the implicit `none`, which
  `cast.json` must not define. `admin` and `banned` hold their
  roles on `tadoku/prod` through the shared `relationships.json`. Tenant
  variants, prefixed `alpha_`, use the same subjects in signed tokens for
  `e2e/alpha-0000000a`, and hold a role there only through a relationship for
  that tenant.
- To add a member, sign a token with the
  [fixture recipe](./http-e2e.md#signing-a-new-fixture-token), append its public key when you
  use a new signing key, add the token to `cast.json` and its `member`
  constant to `services/tadoku-api/e2e/journey_test.go`, and add any relationship
  to `relationships.json`.

### Tenant isolation

`TestTenantIsolationJourney` uses the restricted PostgreSQL application role
and real Valkey. Its requests create one log in each tenant, then check
separate leaderboards, cache keys, scoped worker outcomes and bans.

Flipt evaluation and management use the suite's tenant-aware protocol fixture.
This journey therefore verifies application routing and independent flag
state, not the Flipt server's storage or SDK snapshot behavior. Those boundaries
require separate real-provider verification.

### Regenerating journey goldens

The same `-update-goldens` command and source root as the golden-case tables
also cover journey `golden.http` and `verify.json` files. It never creates a
missing file, so add empty placeholders before recording a new journey, and
review the complete diff.
