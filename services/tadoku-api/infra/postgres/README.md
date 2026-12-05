# PostgreSQL helpers

`RunInTransaction` and `Executor` implement Tadoku API transactions. Their rules
are documented in [Database and migrations](../../../../docs/docs/tadoku-api/database.md#transactions).

## Tests

The tests need disposable PostgreSQL and PgBouncer; from the repository root:

```sh
eval "$(tools/test-services.sh up)"
bazel test --@rules_go//go/config:race \
  //services/tadoku-api/infra/postgres:all \
  //services/tadoku-api/internal/timex:timex_test
tools/test-services.sh down
```

Gazelle excludes `pgbouncer_test.go`; maintain the `pgbouncer_test` target's
dependencies by hand when its imports change. Session settings belong only in
that test's deliberately unsafe control, never in application code. Secondary
cleanup transport failures are not simulated.
