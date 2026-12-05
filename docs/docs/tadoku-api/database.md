---
title: Database and migrations
description: How Tadoku API ships migrations, which database features it uses, SQL style, sqlc code generation, application-owned transactions and how PostgreSQL errors map to responses.
sidebar_position: 4
---

# Database and migrations

Read this when you write a migration, change a SQL query or open a transaction.

## Migrations

Migrations live in `services/tadoku-api/migrations/` as numbered pairs,
`NNNN_<description>.up.sql` and `NNNN_<description>.down.sql`, using the next
free number. Each ships as a standalone change; CI rejects mixed or edited
migrations.

A migration must stay compatible with the application version currently
deployed. Additive migrations land before the code that uses them; destructive
or cleanup migrations land later, in their own pull request, once the old code
is no longer deployed.

The **Migration safety** CI check flags risky patterns in changed `.up.sql`
files; its messages state each rule. Run it locally with
`bazel run //tools/ci/migrationsafety/cmd -- services/tadoku-api/migrations/NNNN_name.up.sql`.
It does not query a database or judge table size, so change the migration to
clear a finding. When a finding is intended and safe, a required reviewer of
the `migration-safety-override` environment can approve that run's **Approve
migration safety findings** job; the approval covers every finding on the run,
so read them first.

## Schema design

- Do not create application-defined database functions, stored procedures or
  triggers. Keep business behavior in the application and domain layers.
- A trigger needs the maintainer's explicit approval, recorded in its pull
  request. It must meet all of these conditions:
  - It maintains derived data that every writer of its source tables must keep
    consistent, including writers outside the application, such as operator
    SQL and cascades.
  - It cannot fail a valid write, including a cascade from deleting a test
    tenant.
  - A test fails when a table the derived data depends on has no trigger.
  - Integration tests pin what each kind of write changes.

  Write trigger functions in PL/pgSQL. A `security definer` function pins
  `search_path`.
- Use declarative database features for data integrity and performance:
  `not null`, `check`, unique and foreign-key constraints, and indexes.

## SQL style

Always write SQL keywords in lowercase: `select` and `create table`, not
`SELECT` and `CREATE TABLE`.

Layout applies to migrations, sqlc queries, seed scripts and SQL embedded in
Go:

- A statement that does not fit on one line puts each clause (`select`,
  `from`, `where`, `order by` and so on) on its own line. A `where` with
  several conditions puts one condition per line, with `and` or `or` leading.
- Write `case` expressions over several lines: `case`, each `when ... then`,
  `else` and `end` on their own lines.
- Separate items in column and value lists with `, `.
- An `insert` with several rows puts one row per line.

Contest-window rules belong to `services/tadoku-api/domain/contestwindow`. Go
calls its predicates; SQL that filters by the window binds the date bounds it
computes instead of the current time.

## Paginated query enrichment

Presentation-only values that do not affect filtering or ordering may be
aggregated after pagination. Preserve the count-only row of an empty page and
empty arrays for rows without related values. Measure filtered, unfiltered and
empty cases with production planner settings and the prepared statement's
sixth execution, and keep pre-pagination aggregation where deferring it adds
work.

## Bounded reference lookups

For an equality lookup on an enforced unique reference key, a lateral subquery
with `limit 1` can stop hash joins scanning whole reference tables. Keep inner
and left join semantics, null handling and result types. Compare existing,
missing, deleted and cross-tenant rows under the runtime role, and keep the
change only when prepared plans improve at representative and larger sizes.

## Aggregate before reference enrichment

When reference columns do not filter aggregate inputs, aggregate on the unique
reference key before looking up presentation columns, keeping join semantics,
aggregate casts and final ordering. Verify with the same checks as bounded
lookups.

## Tenancy

Physical database names and roles are independent of tenant keys
(`services/tadoku-api/internal/tenant`). `TestTenancySchemaGuard` in
`services/tadoku-api/infra/postgres/tenancy_schema_test.go` checks the tenant
column, default and row-level security policy of every tenant-owned table.

For each new tenant-owned table:

- Add a non-null `tenant` column with the transaction tenant default and a
  foreign key to `tenants(key)` with `on delete cascade`.
- Enable row-level security and the canonical `tenant_isolation` policy for
  both reads and writes.
- Prefix primary and business-unique keys with `tenant`, and include tenant
  in foreign keys that need to prevent references across tenants.

The owner role applies migrations, owns relations and bypasses row-level
security; it is never the application credential. The runtime role has no
superuser, `bypassrls` or owner membership, has application DML and sequence
privileges, and can read but not change `schema_migrations`. The
`tadoku_tenant_lifecycle` role's grants come from the production
infrastructure hook, not migrations; see the
[tenant lifecycle command](./tenant-lifecycle.md).

Data migrations and operator SQL must set the intended tenant explicitly
inside their transaction:

```sql
begin;
select set_config('tadoku.tenant', 'tadoku/prod', true);
-- The intended scoped statements go here.
commit;
```

Never set the tenant per session, in pool startup parameters, on a role or on
a database; PgBouncer transaction pooling hands the server session to other
clients. `pg_cron` commands follow `services/tadoku-api/migrations/README.md`.

## sqlc code generation

Queries live in `services/tadoku-api/sql/<feature>/`. Regenerate after
changing a query, from the repository root:

```sh
./scripts/generate-sqlc.sh
```

- Queries return explicit result columns, not whole table rows. sqlc reuses a
  table model for `select *`, `table.*`, `returning *` and an equivalent
  complete list in table order, so adding a column would change generated code
  that a standalone migration PR cannot contain.
- Commit the complete generated diff. If it is unexpected, investigate the
  query inputs and the pinned sqlc version; do not discard it.

## Transactions

`postgres.RunInTransaction(ctx, pool, callback)` in
`services/tadoku-api/infra/postgres/` owns begin, commit and rollback.
Repositories take a handle with `postgres.Executor(ctx, pool)` for each
operation:

```go
db, err := postgres.Executor(ctx, r.pool)
if err != nil {
    return err
}
return queries.New(db).InsertItem(ctx, params)
```

- The application owns transactions. Open one only when the operation needs
  one.
- Finish all work and row iteration before the callback returns. Do not run
  parallel SQL on one transaction or hold it across network or cache
  operations.
- A commit transport error can leave the persistence outcome uncertain.

The helper's own test setup is described in
`services/tadoku-api/infra/postgres/README.md`.

## PostgreSQL errors

`services/tadoku-api/infra/postgres/errors.go` classifies errors and
`services/tadoku-api/transport/http/errors.go` maps them to responses.

- A repository translates `pgx.ErrNoRows` into the operation's own error.
- Check a SQLSTATE in a repository only where the operation gives that
  constraint a meaning. Other constraint violations are not client conflicts.
- A `503` is not a safe-retry signal; failed transactions are never retried or
  replayed.
