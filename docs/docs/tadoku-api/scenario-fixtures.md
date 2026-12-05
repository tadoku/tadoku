---
title: Scenario fixtures
description: How a Tadoku API E2E scenario owns private test tenants, business clock and IDs, how golden cases and journeys run as scenarios, the production baseline, and which scenario tests may run in parallel.
sidebar_position: 6.6
---

# Scenario fixtures

Read this when you write or convert an E2E scenario that owns its own tenants
instead of resetting the whole database, or make an E2E test parallel. Golden-case layout is in
[HTTP end-to-end tests](./http-e2e.md) and journeys in
[User journeys](./user-journeys.md).

`services/tadoku-api/e2e/scenario_test.go` gives one independent scenario its
own tenants, seeds, signed cast, scoped workers, business clock and UUID
stream, and tears them down. A scenario never calls `reset`. Call
`newScenario` after any `t.Parallel`, and move time with `s.clock`, never
`timex.TheWorld`. Scenario seeds run through `testpostgres.Database.SeedTenant`,
which confines every statement to the role's tenant, so let column defaults
supply the tenant.

## Golden cases and journeys as scenarios

`services/tadoku-api/e2e/fixture_scenario_test.go` runs a checked-in golden
case or journey in its own scenario: switch `runCase` to `runScenarioCase` and
`runJourney` to `runScenarioJourney`. The `primary` role stands in for
`tadoku/prod`, and every other fixture tenant a case names needs a
`fixtureTenant` mapping to its own role. Only the rules for
[parallel scenarios](#parallel-scenarios) decide whether a case may switch;
cases with process-wide fixtures and journeys with an `afterReset` fault stay on
the serial runners.

Identical IDs in different tenants are safe only in tables keyed by tenant.

### Production baseline

A scenario cannot write `tadoku/prod`, yet some authorization rules evaluate
it whatever the request's tenant. `resetRelationships` in
`services/tadoku-api/e2e/relationships_test.go` seeds a fixed production
administrator and ban for two dedicated subjects. A serial test that resets
PostgreSQL without a relationship seed still calls `resetRelationships`, so the
last serial reset leaves the baseline for the parallel phase.

- A scenario case that proves a production grant or ban does not reach a test
  tenant names the baseline relationship in its table row and first checks
  read-only that `tadoku/prod` still holds it, so a missing baseline fails the
  case instead of passing without testing anything.
- Scenarios only read the baseline, and no test writes it or reuses its
  subjects.
- A case about a test tenant's grant or ban not reaching production needs no
  baseline; the `primary` role stands in for `tadoku/prod`.

## Parallel scenarios

A top-level E2E test may call `t.Parallel` only when all of these hold:

- It calls `newScenario` after `t.Parallel` and sends every request and runs
  every worker through that scenario.
- It reaches no process-wide or shared mutation: no `reset`, `resetIdentity`
  or `db.Reset`, no Flipt `Reset` or `SetUnavailable`, none of the clock, UUID
  or JWT-time writes in [Time in tests](./http-e2e.md#time-in-tests), no
  `t.Setenv`, no schema, trigger or sequence fault, and no write to shared
  reference data or the canonical tenant.
- It does not depend on process-wide fixture state a serial test may leave
  behind, such as the Flipt fixture's unavailable mode.

Go starts parallel top-level tests only after every serial top-level test has
returned; that barrier is the only exclusion. A serial test that writes shared
reference data, such as `languages`, restores it before it returns with
`resetAfter` or cleanup.

Keep every step of a scenario sequential. Parallel subtests are only for
scenarios that deliberately overlap and wait for each other with
`meetScenario`. Raise the E2E target's `-test.parallel` only with measured
memory, CPU and connection headroom.
