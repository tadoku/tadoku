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

A scenario never calls `reset`.

## Golden cases and journeys as scenarios

Cases with process-wide fixtures and journeys with an `afterReset` fault stay
on the serial runners; the other cases may switch to `runScenarioCase` or
`runScenarioJourney`.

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

## Parallel scenarios

A parallel test sends every request through its scenario, also through a
private router (`s.serveWith`). The shared routers refuse other requests while
a parallel scenario is live; private routers cannot tell.

A parallel test makes no write to shared reference data or the canonical
tenant. A serial test that writes shared reference data, such as `languages`,
restores it before it returns with `resetAfter` or cleanup.

Raise the E2E target's `-test.parallel` only with measured
memory, CPU and connection headroom.
