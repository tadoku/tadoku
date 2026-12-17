---
title: Development data
description: How to seed fixture accounts, reseed a branch tenant, turn on its feature flags and run a branch that changes a migration.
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
starts off for everyone. To test a gated page, put Dev Admin and Dev Reader in
the flag's access segment (`oauth-apps-access` for `oauth-apps`). Forward the
development Flipt service in another terminal:

```sh
kubectl --context homelab-talos-prod -n tdk-dev-flipt port-forward svc/flipt 18080:8080
```

then set the segment's members in your namespace only:

```sh
route=$(dev status --owner alice | jq -r .route)
api=http://127.0.0.1:18080/api/v2/environments/test/namespaces/tadoku_$route/resources
curl -fsS "$api/flipt.core.Segment/oauth-apps-access" |
  jq '{key: .resource.key, revision, payload: (.resource.payload
    | .constraints[0].value = (["00000000-0000-4000-8000-000000000001",
                                "00000000-0000-4000-8000-000000000002"] | tojson))}' |
  curl -fsS -X PUT -H 'Content-Type: application/json' --data @- "$api" >/dev/null
```

The list replaces the segment's members, and `[]` turns the flag off again; a
tenant reseed keeps them, and `dev down` deletes the namespace. Never change the
shared namespaces or a flag's rollout policy this way.

## Migration branches

Schema changes follow the standalone migration release contract in
[Database](../tadoku-api/database.md). A migration-only change selects no
deployable; add the API explicitly, which also selects its private worker:

```sh
dev up --owner alice --service tadoku-api
```

Inspect a retained branch database that fails closed with
`scripts/dev/branch-db inventory <route>`; see its `--help` before deleting it.

After the migration merges and deploys to the shared base, rebase onto updated
`main`, run `dev down --owner alice`, then `dev up --owner alice`.
