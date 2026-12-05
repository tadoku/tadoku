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

- Test meaningful behavior and risk, not every change: production
  authentication and HTTP contracts, persistence and data integrity, and
  nontrivial domain rules. No new test is a valid choice for trivial,
  documentation-only, generated-output-only and test-removal changes.
- Do not add tautological assertions, constant or schema equality checks,
  pass-through or error-wrapper assertions, or coverage a shared boundary
  already provides.
- Do not export internals, broaden visibility, or add dependencies or
  abstractions solely to enable an assertion. When a test is explicitly
  removed, do not recreate equivalent coverage elsewhere unless asked.
- Prefer real-database repository tests plus HTTP E2Es over isolated
  feature-service tests. Do not add database-backed feature-service tests.
  Unit tests cover pure parameter validation and domain rules. Cover shared
  dependency failures and route ownership once, at their own boundaries.
- Use Go's standard `testing` package: ordinary comparisons, `t.Fatalf` for
  failed prerequisites, `t.Errorf` for independent checks, `t.Cleanup` and
  `errors.Is` or `errors.As`. Do not add Testify or another assertion
  framework.

## Running tests

```sh
eval "$(tools/test-services.sh up)"
bazel test //services/tadoku-api/... --test_output=errors
bazel test //services/tadoku-api/e2e:e2e_test --test_filter=TestAuthentication
```

`tools/test-services.sh` starts the disposable PostgreSQL, PgBouncer and Valkey
that tests require. Pass `--nocache_test_results` after changing your local
services. Tag a target `no-cache` only when its result depends on something
outside its inputs, such as property tests' fresh seeds.

## Test infrastructure

`services/tadoku-api/internal/testpostgres/` provides disposable databases with
an owner `Pool` for fixture reset and verification SQL, a restricted `AppPool`
for application code, and `SeedTenant` for
[scenario fixtures](./scenario-fixtures.md). Each Valkey suite uses its own
logical database; see `services/tadoku-api/e2e/sharding_test.go`.

## HTTP shard coverage

Use native Bazel `shard_count` to select top-level tests; do not add an
application test selector. Before changing sharding, compare test XML from an
unsharded and a sharded run with
`services/tadoku-api/e2e/check_shard_inventory.py`.

Limit concurrent test processes with `--local_test_jobs` against the runner's
measured memory, CPU and database capacity, and measure normal and race builds
separately.

## Repository and package tests

- Test code follows [Go style](./go-style.md), and database tests in feature
  packages follow the
  [feature package layout](./conventions.md#feature-package-layout).
- Database helpers take contexts and return errors, with explicit `Close`
  cleanup instead of depending on `testing.TB`.
- Raw owner-pool fixture inserts name the tenant column explicitly; a context
  value alone does not scope raw pool SQL.
- Repository and transaction tests own their databases and may run in
  parallel; use `--local_test_jobs=1` if local targets contend.
- Rules for parallel tests and process-wide state are in
  [Time in tests](./http-e2e.md#time-in-tests). Split a slow serial target with
  `shard_count`. Tests that create real Flipt SDK clients stay serial within a
  process, because concurrent clients race in the SDK's WebAssembly runtime.
- The `services/tadoku-api/infra/postgres/` helper tests have their own setup in
  `services/tadoku-api/infra/postgres/README.md`.
- Tests using `testing/synctest` create and close every database pool used in
  the bubble inside it, copying the fixture pool configuration; shared pools can
  abort the process. Keep SMTP listeners outside the bubble.

## Property tests

- Write a
  [property-based test](https://github.com/flyingmutant/rapid#what-is-property-based-testing)
  with [rapid](https://pkg.go.dev/pgregory.net/rapid) when a rule must hold
  over a combinatorial input space and an independent model states the
  expected result. Keep example tests for the cases a reader should see, and
  check each outcome a property must cover on a fixed case.
- Draw from small pools so values collide, and build them through the public
  constructors. Generate invalid input only when the property is about
  rejecting it.
- Test a stateful component with
  [`T.Repeat`](https://pkg.go.dev/pgregory.net/rapid#T.Repeat) against an
  in-memory model of the expected state; storage stays real.
- A database property keeps one disposable database and deletes its rows at
  the start of each case.
- A target with property tests is tagged `no-cache` and passes
  `-rapid.nofailfile` in its `args`. Replay a failure with
  `bazel test <target> --test_filter=<Test> --test_arg=-rapid.seed=<seed>`.

## Tenancy guard and isolation

`services/tadoku-api/infra/postgres/tenancy_schema_test.go` fails until a new
table has row-level security, a tenant column and its canonical policy.

Exercise changes to `scripts/dev/seed/` against a disposable migrated database
with canonical and test tenant keys, and retain the command and row comparison.
