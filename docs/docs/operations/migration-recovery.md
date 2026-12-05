---
title: Database migration recovery
description: How to contain and repair a failed Tadoku API migration that left schema_migrations dirty, using the inspect and force recovery commands.
---

# Database migration recovery

Read this when Tadoku API's Argo CD migration Job fails and
`schema_migrations.dirty` is `true`. `/migrate-recovery` in
`services/common/migrate-recovery/` provides `inspect` and a metadata-only
`force`.

## Development migration branches

See
[Migration branches](../develop/development-data.md#migration-branches) for the
profile. A failed branch migration task prevents overlay startup; retain its output, database owner/marker and migration metadata before
diagnosis. Stop the owning loop and confirm no migration or recovery process
is active for that database. Fix forward; `force` still requires the physical
schema assessment and human review described below.

Do not point the branch task or a recovery Job at shared `tadoku`, copy
production credentials, run down migrations, or erase the retained database as
a retry shortcut. Removing the database requires the approval in
[Development base data safety](./development-base.md#data-safety).

## Safety rules

1. Never use `force` to make an error disappear. It changes only
   `schema_migrations`; it does not repair tables or data.
2. Stop automated retries before inspecting or repairing the database.
3. Ensure exactly one migration or recovery process can access the affected
   database.
4. Record the failed image digest, migration version, Job logs, Git revision,
   database state, and recovery commands in the incident.
5. Take and verify a database backup or PITR recovery point before manual SQL
   or metadata repair.
6. Have a human review the physical schema assessment, repair SQL, and
   selected target version.
7. Prefer a forward fix. Do not run destructive down migrations during an
   incident.

## 1. Contain the rollout

1. Terminate the affected Argo CD sync operation.
2. Disable automated sync and image updates for the affected Application.
3. Confirm that the failed migration Job did not deploy the new API image.
4. Confirm that the previous API Deployment is available and passes basic
   health checks.
5. Confirm that no migration or recovery Pod is currently running.

Do not start another Argo sync while recovery is in progress.

## 2. Preserve evidence and backup

Backups and point-in-time recovery (PITR) come from the provider; see
[Database recovery](./identity-recovery.md#database-recovery).

Capture:

- the failed Job YAML and Pod logs;
- the Application operation result;
- the migrations image digest;
- the migration filenames embedded in that image;
- the current database backup status and PITR recovery point.

Create an incident-specific backup before modifying the database. Verify that
the backup can be listed or restored in an isolated environment.

## 3. Inspect migration metadata

Before running a recovery Job, verify that the chosen `tadoku-api-migrations`
image contains `/migrate-recovery` and the exact SQL migration set for the
failed release, and pin its reviewed digest. Do not substitute a newer image.

Use the same database owner Secret and migration source as the migration
Job `tdk-prod-tadoku-api/tadoku-api-migrate`:

```yaml
apiVersion: batch/v1
kind: Job
metadata:
  name: tadoku-api-migration-inspect
  namespace: tdk-prod-tadoku-api
spec:
  backoffLimit: 0
  template:
    spec:
      automountServiceAccountToken: false
      restartPolicy: Never
      containers:
        - name: inspect
          image: ghcr.io/tadoku/tadoku/tadoku-api-migrations:prod@sha256:REPLACE_WITH_VERIFIED_DIGEST
          command: ["/migrate-recovery"]
          args:
            - "-source"
            - "file:///migrations"
            - "inspect"
          env:
            - name: POSTGRES_HOST
              valueFrom:
                secretKeyRef:
                  name: tadoku-planetscale-admin
                  key: postgres-host
            - name: POSTGRES_PORT
              valueFrom:
                secretKeyRef:
                  name: tadoku-planetscale-admin
                  key: postgres-port
            - name: POSTGRES_DATABASE
              valueFrom:
                secretKeyRef:
                  name: tadoku-planetscale-admin
                  key: postgres-database
            - name: POSTGRES_SSLMODE
              valueFrom:
                secretKeyRef:
                  name: tadoku-planetscale-admin
                  key: postgres-sslmode
            - name: POSTGRES_USER
              valueFrom:
                secretKeyRef:
                  name: tadoku-planetscale-admin
                  key: postgres-user
            - name: POSTGRES_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: tadoku-planetscale-admin
                  key: postgres-password
```

Cross-check its output directly:

```sql
select version, dirty from schema_migrations;
```

If the two results disagree, stop and investigate the database URL,
`search_path`, and migration table configuration.

## 4. Determine the physical database state

A dirty version means migration `V` started but did not complete cleanly. It
does not prove whether zero, some, or all statements took effect. The runner
sends each file as one query, so PostgreSQL applies a multi-statement file in
one implicit transaction. A non-transactional migration, such as
`create index concurrently`, can leave partial state; its header comment must
say why it runs outside a transaction and how to detect and repair a partial
run.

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

## 5. Repair the physical state

The preferred options are:

1. finish the failed migration manually so the database exactly matches `V`;
2. reverse only the known partial effects so it exactly matches the previous
   successful version;
3. restore from the pre-migration backup or PITR point.

Save reviewed repair SQL in the incident record before execution. Run it in an
explicit transaction when PostgreSQL supports transactional execution for all
included statements.

After the repair, repeat all schema and data checks before changing migration
metadata.

## 6. Repair migration metadata

Only after the physical database has been verified, run `force`. For a dirty version `13` whose physical changes were completely reverted to
version `12`:

```text
/migrate-recovery \
  -source file:///migrations \
  -expected-version 13 \
  -target-version 12 \
  -confirm-target-version 12 \
  force
```

Supply credentials through the same `POSTGRES_*` variables as the inspect Job.
Then run a separate `inspect` Job as an independent check. Expected output:

```text
version=12 dirty=false
```

Retain the recovery Job and logs as evidence until the incident is closed.

## 7. Ship a forward fix

1. Never edit a migration that succeeded in another environment.
2. Add a new forward migration that is safe from the verified database state.
3. Test it against a disposable PostgreSQL database; `k8s/dev/base/e2e/migrations.cjs`
   covers the runner's first-run, failure, recovery and no-op paths.
4. Publish a reviewed Tadoku API migrations image containing the corrected migrations.
5. Manually sync the Application while automated sync remains disabled.
6. Verify:
   - the migration Job succeeds;
   - `schema_migrations.dirty` is `false`;
   - the Deployment rolls out only after migration success;
   - API and data-integrity smoke checks pass;
   - a subsequent migration run reports `no change`.
7. Restore image updates and automated sync only after the soak period.
