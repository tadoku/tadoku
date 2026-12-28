---
title: Database and migrations
description: Rules for Tadoku API schema design and tenancy, query enrichment and reference lookups, and sqlc code generation.
sidebar_position: 4
---

# Database and migrations

## Schema design

- Do not create application-defined database functions, stored procedures or
  triggers without the `db-object-approved` label, which only the maintainer
  sets. Keep business behavior in the application and domain layers.
- A trigger must meet all of these conditions:
  - It cannot fail a valid write, including a cascade from deleting a test
    tenant.
  - A test fails when a table the derived data depends on has no trigger.

  Write trigger functions in PL/pgSQL. A `security definer` function pins
  `search_path`.
- Give every new table a primary key. If it can't have one, name a unique index
  on `not null` columns with `alter table … replica identity using index …`.
  The read-only copy of production leaves out a table that has neither.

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

For each new tenant-owned table:

- Add a non-null `tenant` column with the transaction tenant default and a
  foreign key to `tenants(key)` with `on delete cascade`.
- Enable row-level security and the canonical `tenant_isolation` policy for
  both reads and writes.
- Start every primary key, unique key or index and foreign key to another
  tenant-owned table with `tenant`. `TestTenancySchemaGuard` checks this for
  every table but `jobs`.

The owner role applies migrations, owns relations and bypasses row-level
security; it is never the application credential. The runtime role has no
superuser, `bypassrls` or owner membership, has application DML and sequence
privileges, and can read but not change `schema_migrations`.

Operator SQL must set the intended tenant explicitly inside its transaction:

```sql
begin;
select set_config('tadoku.tenant', 'tadoku/prod', true);
-- The intended scoped statements go here.
commit;
```

## sqlc code generation

- Queries return explicit result columns, not whole table rows. sqlc reuses a
  table model for `select *`, `table.*`, `returning *` and an equivalent
  complete list in table order, so adding a column would change generated code
  that a standalone migration PR cannot contain.
