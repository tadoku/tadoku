---
title: Development data
description: Which databases and tenants the development base and your branch use, how to seed fixture accounts, how migration branches get an isolated database, and how leaderboard caches and jobs are scoped on shared Valkey.
---

# Development data

Read this when you seed the shared base, need to know which database and tenant
your branch uses, run a branch that changes a migration, or check leaderboard
caches and jobs on a branch. [Development environment](./environment.md) covers
installing dev-cli and starting, opening and cleaning up a branch.

## Shared base data

Argo CD runs the base migrations automatically during full syncs; see
[Development base](../operations/development-base.md#automatic-migrations).
Selective resource sync skips those migration hooks, so never use it for a
release.

## Seed data

`make dev-seed` seeds the shared base with tenant `tadoku/prod`; its steps are
in `scripts/dev/seed-db.sh`, and the fixture account rules are in
[Tenant lifecycle](../tadoku-api/tenant-lifecycle.md#development-accounts-and-cleanup-inspection).
The first run, and any run that repairs missing fixtures, changes shared
identities and base data. Reruns keep existing rows, including user edits. After
a `SIGKILL`, stop the leftover `kubectl port-forward` yourself.

Dev Admin and Dev Reader keep the UUIDs that own the seeded contests. Only the
seed creates these contests and their owner never changes, so a registered
account cannot become a fixture. See
[Authorization](../architecture/authorization.md#seeding-an-administrator-in-development)
for the role details.

| Account | Email | Role |
| --- | --- | --- |
| Dev Admin | `dev@tadoku.app` | Administrator |
| Dev Reader | `reader@tadoku.app` | Reader |

The development fixture password is `tadoku`. Override the emails and passwords
outside Git with `TADOKU_DEV_ADMIN_EMAIL`, `TADOKU_DEV_ADMIN_PASSWORD`,
`TADOKU_DEV_READER_EMAIL` and `TADOKU_DEV_READER_PASSWORD`. Do not change shared
fixture passwords, profiles or canonical roles.

## Branch tenants

`tdk-dev-data/tadoku-dev-db` is the only Postgres server. An ordinary branch
uses the base `tadoku` database with its own tenant, `tadoku/<route>`; the
`tenant` hook in `.dev/config.yaml` provisions and seeds it with the same
fixture accounts and IDs, and down removes it. If the canonical fixture users
are missing, ask the operator to run `make dev-seed`; the branch task never
seeds the base. Supply custom fixture credentials privately, through an ignored
task-template override or Secret references.

`.dev/seed.sql` adds branch-only contest data that the API cannot create,
because it attaches logs only to started, unfinished contests and locks scoring
from a contest's first day.

Provisioning or seeding failure prevents overlay startup; retrying is safe.
Reseed your branch tenant explicitly with:

```sh
dev task --owner alice tenant
```

Never delete a task Lease to force a retry; first prove that the abandoned
holder has stopped. Fixture accounts get no session; sign in through the
branch API. Fixture accounts come only from the native fixture command;
`.dev/seed.sql` inserts only extra participant users.

## Migration branches

Schema changes follow the standalone migration release contract in
[Database](../tadoku-api/database.md). A changed path under
`services/tadoku-api/migrations/`, including an uncommitted scratch migration,
selects profile `isolated-database`, which migrates a branch database
`tadoku-<route>` and keeps the same tenant. A migration-only change selects no
deployable; add the API explicitly, which also selects its private worker:

```sh
dev up --owner alice --service tadoku-api
```

A retained branch database that fails closed must be inspected using
[Development base data safety](../operations/development-base.md#data-safety);
deleting it needs separate exact-name approval. Do not transfer ownership, reset
it or drop it to make startup pass. For a dirty branch migration, follow
[Migration recovery](../operations/migration-recovery.md#development-migration-branches).

After the migration merges and deploys to the shared base, rebase onto updated
`main`, run `dev down --owner alice`, then `dev up --owner alice`.

## Leaderboards on shared Valkey

- Leaderboard keys and jobs are scoped by tenant, so branches share Valkey and
  the job queue with the base.
- A frontend-only branch uses the base API and base worker on its tenant.
  Selecting a branch API or worker starts both, and the branch worker claims
  only its tenant's jobs.
- Jobs the base claimed before the branch worker started may finish there;
  compare job tenant and worker evidence when verifying ownership.
- Follow [Migrate a job contract from v1 to v2](../tadoku-api/jobs-versioning.md)
  before changing a payload; pairing workloads does not make incompatible
  versions safe.
- To check your worker's readiness, metrics and job rows, follow
  [Run jobs on your development branch](../tadoku-api/jobs-operations.md#run-jobs-on-your-development-branch).
