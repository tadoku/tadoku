---
title: Testing
description: What to test in Tadoku API and how, from test principles, test layout and shared infrastructure to repository, package and property tests, and where HTTP end-to-end tests and user journeys are documented.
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
  Black-box package tests cover pure parameter validation and domain rules.
- Outside a service's top-level `e2e/`, every test is black-box: see
  [Test layout](#test-layout).
- Use `t.Fatalf` for failed prerequisites and `t.Errorf` for independent
  checks.

## Running tests

Pass `--nocache_test_results` after changing services you started yourself
whose URLs stay the same.

`--test_filter` applies to every test target in the command. A Go test target
with no matching test runs none and still reports `PASSED`, often in 0.0s, and
its log says `testing: warning: no tests to run`. Pass the filter with only the
targets that contain the test.

Each API E2E shard leases one Valkey database. With `--runs_per_test=2`,
Bazel can run two copies of the same shard at once and the second lease fails.
To repeat a journey with the same disposable services, run it twice in sequence
and disable the test cache each time.

```sh
(
  for run in 1 2; do
    bazel test //services/tadoku-api/e2e:e2e_test --test_filter=TestAccountDeletion --nocache_test_results || exit 1
  done
)
```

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

## Test layout

Outside `services/<service>/e2e/`, every Go test file is `package <name>_test`
and goes through the exported API, against real PostgreSQL or Valkey where the
code touches them. gopolicy's `test-layout` rule rejects:

- a white-box test, in the package it tests;
- an `export_test.go` file that re-exports internals to tests;
- a test in `package main`. Test a service binary by running it from `e2e/`;
  test a tool by running the built binary from `package main_test`, as
  `tools/ci/gopolicy/testlayout_test.go` does.

Do not export an identifier only so a test can reach it; test the behaviour
that uses it. The rule reads every test file, whatever its build tags. A nested
`e2e/` directory, such as `features/x/e2e/`, gets no exemption.

`tools/ci/gopolicy/test-layout-allowlist.txt` lists the files that broke the
rule when it was adopted. It only shrinks: gopolicy fails on a line whose file
no longer breaks the rule, and `tools/ci/check_pr_diff.sh` fails on a line the
pull request adds. Renaming or moving a listed file makes it a new path, so
convert it instead. To clear a file, rewrite it as a black-box test, move its
cases to `e2e/`, or delete it when an E2E already covers it, then delete its
line.

Frontend tests follow the same rule: oxlint rejects `vi.mock` and `vi.doMock`.
See [Frontend linting](../frontend/linting.md#module-mocks).

## Repository and package tests

- Database helpers return errors and give their resources an explicit `Close`.
- Raw owner-pool fixture inserts name the tenant column explicitly; a context
  value alone does not scope raw pool SQL.
- A test that changes process-wide state calls `serialtest.Require` before
  the change and never runs in parallel. gopolicy requires the call for the
  changes it recognises, and `Require` fails a parallel test. Split a slow
  serial target with `shard_count`.
- A `testing/synctest` bubble never uses any pool or client opened outside it
  and starts listeners outside the bubble. The
  checks see only the bubble's own body, and outside `e2e/` only its pools and
  listeners.

## Property tests

Property tests use [rapid](https://pkg.go.dev/pgregory.net/rapid).

- Check each outcome a property must cover on a fixed case, and keep example
  tests for the cases a reader should see.
- Generate invalid input only when the property is about rejecting it.
- A database property deletes its rows at the start of each case.

## Tenancy guard and isolation

Exercise changes to `scripts/dev/seed/` against a disposable migrated database
with canonical and test tenant keys, and retain the command and row comparison.
