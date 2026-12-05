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

Put a journey's step table in the `*_journeys_test.go` file for its domain in
`services/tadoku-api/e2e/`. `services/tadoku-api/e2e/journey_test.go` defines
the fixture layout and step kinds and fails on anything it does not expect.

### Steps

- Request steps name a cast member; the runner injects its token.
- An identity step that needs a signed-in account sends a synthetic
  `Cookie: tadoku_session=…` in `request.http`. The journey's `setup.sql` seeds
  the session with the cookie value's SHA-256 hex digest and a `-- Test safety:`
  comment naming the raw value.
- A request step's optional `others` map replays the same request as other
  members and checks only their status. Add replays only where they add
  information: identities that must be rejected on mutating steps, `banned`
  included, and a second user only to observe limited visibility of a resource.
- Replays must not legitimately mutate state, so an identity that is supposed to
  succeed at a write gets its own step.
- Reserve verify steps for effects no endpoint exposes, such as soft deletes,
  job rows and audit entries; API-observable persistence belongs in the next
  request or a repository test.
- Verify queries end with `order by` and select only application-supplied
  columns; database-defaulted IDs and `now()` timestamps are not deterministic.
- A `run_worker` step fails when no eligible job is queued, and completes every
  eligible job, including jobs those jobs enqueue, before the next step.
  `run_branch_worker` with `forTenant` does the same for one test tenant.

### Reset and time

- A journey passed to `runScenarioJourney` seeds its own tenants instead of a
  reset; see
  [Scenario fixtures](./scenario-fixtures.md#golden-cases-and-journeys-as-scenarios).
- A serial journey is reset once, with no resets between steps; see
  [Relationship files](./http-e2e.md#relationship-files). A journey may seed an
  external cache or install a fault after reset; it removes a fault in cleanup.

### Cast

To add a cast member, sign a token with the
[fixture recipe](./http-e2e.md#signing-a-new-fixture-token), add it to
`cast.json` and its `member` constant to
`services/tadoku-api/e2e/journey_test.go`, and add any relationship to
`relationships.json`.

### Tenant isolation

Flipt evaluation and management in journeys use the suite's tenant-aware
protocol fixture, so they verify application routing and independent flag
state, not the Flipt server's storage or SDK snapshot behavior. Those boundaries
require separate real-provider verification.

### Regenerating journey goldens

`-update-goldens` also covers journey `golden.http` and `verify.json` files but
never creates a missing file, so add empty placeholders before recording a new
journey.
