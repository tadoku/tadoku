---
title: Testing
description: What to test in Tadoku API and how, from test principles and shared infrastructure to repository, package and property tests, and where HTTP end-to-end tests and user journeys are documented.
sidebar_position: 5
---

# Testing

Read this when you add or change a Tadoku API test. HTTP golden cases are in
[HTTP end-to-end tests](./http-e2e.md) and chained scenarios in
[User journeys](./user-journeys.md).

## Principles

- No new test is a valid choice for trivial, documentation-only,
  generated-output-only and test-removal changes.
- Prefer real-database repository tests plus HTTP E2Es over isolated
  feature-service tests. Do not add database-backed feature-service tests.
  Unit tests cover pure parameter validation and domain rules.
- Use `t.Fatalf` for failed prerequisites and `t.Errorf` for independent
  checks.

## Running tests

Pass `--nocache_test_results` after changing services you started yourself
whose URLs stay the same. Tag a target `no-cache` only when its result depends on something
outside its inputs, such as property tests' fresh seeds.

## Test infrastructure

`services/tadoku-api/internal/testpostgres/` provides disposable databases with
an owner `Pool` for fixture reset and verification SQL, a restricted `AppPool`
for application code, and `SeedTenant` for
[scenario fixtures](./scenario-fixtures.md). Each Valkey suite uses its own
logical database; see `services/tadoku-api/e2e/sharding_test.go`.

## HTTP shard coverage

Before changing sharding, compare test XML from an
unsharded and a sharded run with
`services/tadoku-api/e2e/check_shard_inventory.py`.

Limit concurrent test processes with `--local_test_jobs` against the runner's
measured memory, CPU and database capacity, and measure normal and race builds
separately.

## Repository and package tests

- Database helpers return errors and give their resources an explicit `Close`.
- Raw owner-pool fixture inserts name the tenant column explicitly; a context
  value alone does not scope raw pool SQL.
- Rules for parallel tests and process-wide state are in
  [Time in tests](./http-e2e.md#time-in-tests). Split a slow serial target with
  `shard_count`. Tests that create real Flipt SDK clients stay serial within a
  process, because concurrent clients race in the SDK's WebAssembly runtime.
- Tests using `testing/synctest` create and close every database pool used in
  the bubble inside it, copying the fixture pool configuration; shared pools can
  abort the process. Keep SMTP listeners outside the bubble.

## Property tests

Property tests use [rapid](https://pkg.go.dev/pgregory.net/rapid).

- Check each outcome a property must cover on a fixed case, and keep example
  tests for the cases a reader should see.
- Generate invalid input only when the property is about rejecting it.
- A database property deletes its rows at the start of each case.
- A target with property tests is tagged `no-cache` and passes
  `-rapid.nofailfile` in its `args`.

## Tenancy guard and isolation

Exercise changes to `scripts/dev/seed/` against a disposable migrated database
with canonical and test tenant keys, and retain the command and row comparison.
