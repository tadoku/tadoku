---
title: Development data
description: How to seed fixture accounts, reseed a branch tenant, which feature flags its fixture accounts get and how to run a branch that changes a migration.
---

# Development data

Read this when you seed the shared base or your branch tenant, or run a branch that
changes a migration. [Development environment](./environment.md) covers
installing dev-cli and starting, opening and cleaning up a branch.

## Shared base data

Argo CD runs the base migrations automatically during full syncs; see
[Development base](../operations/development-base.md#automatic-migrations).
Selective resource sync skips those migration hooks, so never use it for a
release.

## Seed data

`scripts/dev/seed-db.sh --help` describes `make dev-seed` and lists the fixture
accounts. The first run, and any run that repairs missing fixtures, changes shared
identities and base data. Reruns keep existing rows, including user edits.

See [Authorization](../architecture/authorization.md#seeding-an-administrator-in-development)
for the role details.

Do not change shared fixture passwords, profiles or canonical roles;
`tadoku-tenant canonical-development-accounts verify` reports drift.

## Branch tenants

Provisioning or seeding failure prevents overlay startup; retrying is safe.
Reseed your branch tenant explicitly with:

```sh
dev task --owner alice tenant
```

Never delete a task Lease to force a retry; first prove that the abandoned
holder has stopped. Fixture accounts get no session; sign in through the
branch API.

### Feature flags for fixture accounts

Each branch tenant has its own Flipt namespace, `tadoku_<route>` in environment
`test`, seeded from `k8s/dev/base/flipt/features.yaml`, where every gated flag
starts off for everyone. Seeding adds Dev Admin and Dev Reader to
`oauth-apps-access`, and Dev Admin and Dev Organizer to `contest-moderation-access`.
Dev Organizer is a branch-only, non-admin account. Sign in with
`organizer@example.test` and the Dev Reader fixture password.
Dev Reader owns a private contest but cannot open the moderation workspace.
A reseed restores these grants without removing other members. The shared
namespaces and production don't change. `dev down` deletes the branch namespace.

## Migration branches

Schema changes follow the standalone migration release contract in
[Database](../tadoku-api/database.md). A migration-only change selects no
deployable; add the API explicitly, which also selects its private worker:

```sh
dev up --owner alice --service tadoku-api
```

`dev up` skips migration versions the branch database has already applied,
even if you edit the SQL. `dev down` keeps that database. To test the edit
on a fresh database, run `dev down --owner alice`, switch to a new Git
branch with your changes and run the command above.

Inspect a retained branch database with `scripts/dev/branch-db inventory <route>`.
See `scripts/dev/branch-db --help` and get explicit approval for that
database before deleting it.

After the migration merges and deploys to the shared base, rebase onto updated
`main`, run `dev down --owner alice`, then `dev up --owner alice`.
