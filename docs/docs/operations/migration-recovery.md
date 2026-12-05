---
title: Database migration recovery
description: Rules for recovering a failed Tadoku API migration that left schema_migrations dirty, which scripts/ops/migration-incident does not check yet.
---

# Database migration recovery

Read this when Tadoku API's Argo CD migration Job fails and
`schema_migrations.dirty` is `true`. `scripts/ops/migration-incident --help`
is the procedure; these rules are the parts it does not check yet.

## Development migration branches

See
[Migration branches](../develop/development-data.md#migration-branches) for the
profile. Stop the owning loop and confirm no migration or recovery process
is active for that database. Fix forward; `force` still requires the physical
schema assessment and human review described below.

Do not point the branch task or a recovery Job at shared `tadoku`, copy
production credentials, run down migrations, or erase the retained database as
a retry shortcut. Removing the database requires the approval in
[Development base data safety](./development-base.md#data-safety).

## Safety rules

1. Never use `force` to make an error disappear. It changes only
   `schema_migrations`; it does not repair tables or data.
2. Ensure exactly one migration or recovery process can access the affected
   database.
3. Have a human review the physical schema assessment, repair SQL, and
   selected target version.
4. Prefer a forward fix. Do not run destructive down migrations during an
   incident.

## Inspect migration metadata

Before running a recovery Job, verify that the chosen `tadoku-api-migrations`
image contains `/migrate-recovery` and the exact SQL migration set for the
failed release, and pin its reviewed digest. Do not substitute a newer image.

Cross-check the `inspect` output directly:

```sql
select version, dirty from schema_migrations;
```

If the two results disagree, stop and investigate the database URL,
`search_path`, and migration table configuration.

## Determine the physical database state

A dirty version means migration `V` started but did not complete cleanly. It
does not prove whether zero, some, or all statements took effect. The runner
sends each file as one query, so PostgreSQL applies a multi-statement file in
one implicit transaction. A non-transactional migration, such as
`create index concurrently`, can leave partial state.

Compare the failed `V.up.sql` with:

- tables, columns, constraints, indexes, functions, and types;
- affected row counts and data invariants;
- migration logs and PostgreSQL logs;
- the pre-migration backup.

Classify the database into exactly one state:

| State | Required action |
| --- | --- |
| Migration rolled back completely | Verify the schema matches the previous successful version. |
| Migration completed physically | Verify every intended schema and data effect. |
| Migration partially applied but repairable | Apply reviewed SQL to finish it or restore the previous physical state. |
| Physical state or data integrity is uncertain | Restore the database from backup/PITR. Do not use `force`. |

Do not select a target metadata version until the physical state matches that
version exactly.
