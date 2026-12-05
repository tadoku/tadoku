---
title: Development base
description: How Argo CD runs the always-on Tadoku development base on homelab-talos-dev, and how operators bootstrap, migrate, verify and recover it.
---

# Development base

Read this when you operate the Argo CD development base in `k8s/dev/base/`:
first activation, credentials, migrations, image updates, worker ownership or
recovery.

`k8s/dev/base/` is exclusively for the `homelab-talos-dev` cluster.
**Never apply it to another Kubernetes context.** Production is deployed from a
private repository and is not affected by these manifests. To run and verify
your own branch, use [Development environment](../develop/environment.md)
instead; for a map of the components, see
[System architecture](../architecture/index.md).

## Ownership

| Owner | Owns |
| --- | --- |
| Argo CD | The always-running base defined in `k8s/dev/base/`, including automatic migration Jobs, base workloads and internal HTTPRoutes |
| dev-cli | Branch overlays, routing overrides, lifecycle markers and short-lived branch database, migration, tenant, worker-override and teardown tasks; see `.dev/config.yaml` |
| Homelab infrastructure | The Argo CD Application, development Image Updater, canonical Envoy ListenerSets and HTTPRoutes, and Lab CA certificates |
| Platform | The Postgres operator and Envoy Gateway, which must exist before the base syncs |

Migrations run as the owner role `tadoku_owner`; API, worker and seed processes
use the non-owner `tadoku` role. `k8s/dev/base/e2e/migrations.cjs` asserts the
grants.

## Topology

`kubectl kustomize k8s/dev/base` renders the namespaces and workloads. Ordinary
branches use their own test tenant, `tadoku/<route>`, in the base `tadoku`
database, isolated by row-level security; migration branches get their own
database, see [Migration branches](../develop/development-data.md#migration-branches).
Provision Postgres only through the Zalando `postgresql` custom resource; do
not add hand-rolled Postgres Deployments or Helm releases. The base holds no
production data, external backups or notification configuration.

## Images and Image Updater

- The repository's existing CI publishes the GHCR runtime and migration images.
  Do not add another build or push pipeline.
- The development Image Updater writes immutable digests back to
  `k8s/dev/base/kustomization.yaml`. The `image-list` annotation of the homelab
  repository's `tadoku-dev` Argo CD Application
  (clusters/talos/dev/root/tadoku-dev.yaml) owns the tag selections. Change
  them there; Image Updater reverts a selection edited only in the
  Kustomization.
- Authv2 follows [merge → publish → public pulls → base readiness → Image Updater](../frontend/authv2.md#images-and-deployment).
  Delayed public visibility can block its Pod and later sync waves.
- Hook migration images need Image Updater's `force-update`, because successful
  Jobs are removed from the live resource list. Kustomize mirrors the migration
  digest into an API Deployment annotation so a migration-only update triggers a
  full sync.

## Frontend start adapter

`k8s/dev/base/frontend-start.cjs` supplies development runtime endpoints to the
CI-published Webv2 standalone image, whose build-time URLs are frozen. It is a
deployment adapter, not a source-sync server or reusable CLI runtime. See
[Authv2](../frontend/authv2.md) for the account frontend.

## Identity session callback

[Identity gateway configuration](identity-gateway.md) covers credentials,
logging, private SSR and activation.

## Asynchronous worker ownership

The base `tadoku-worker` consumes `jobs` in the base database across tenants
unless dev-cli has set a `tadoku-worker` override for a branch.
[Operate jobs and the worker](../tadoku-api/jobs-operations.md#leaderboard-freshness-and-worker-health)
describes its readiness, metrics, failures and replay.

## Development email

The base sends no email: workers bind `WORKER_EMAIL_ENABLED=false`. Manifests
alone do not prove a cluster sends no email; that needs restarted worker Pods
with the binding.

## Automatic migrations

Full Argo CD syncs apply the resources in the order of their
`argocd.argoproj.io/sync-wave` annotations; migration Jobs are hooks that run
before the API and frontends.

- A failed Job remains for diagnosis and prevents the later application waves
  from starting. Existing healthy application replicas are not deleted.
- A failure does not authorize a database reset, schema downgrade or rollback.
  Fix forward and run another full sync. If a Tadoku API migration left
  `schema_migrations` dirty, follow
  [Database migration recovery](./migration-recovery.md).
- **Never use selective resource sync to release an application**: it skips
  Argo CD hooks. Do not configure `ApplyOutOfSyncOnly=true`.

Base seeding is separate from migrations: `make dev-seed` seeds `tadoku/prod`.
Branch tenants are seeded by dev-cli; see
[Development data](../develop/development-data.md).

## Credentials

[Development credentials](development-credentials.md) covers generated database
roles, Secret bootstrap, provider keys and rotation.

## Activation and bootstrap

Provisioning creates fresh development credentials and auth identities; it
imports no production data or credentials.

1. Obtain approval for provisioning.
2. Inventory the canonical hosts and confirm there are no competing Ingresses
   or HTTPRoutes. A conflicting route can keep serving another workload even
   when these resources are healthy.
3. Make sure `k8s/dev/base/` is on `main`, configure development repository
   access for the Argo CD Application, then start a **full** sync.
4. Once the namespaces and operator-generated Secrets exist, run the bootstrap.
   The initial sync can wait at the Oathkeeper wave until it supplies the
   runtime Secrets.
5. Once the migration Jobs and base workloads are Healthy, seed.

```sh
bash scripts/dev/bootstrap-gitops-secrets.sh
# Wait for migration Jobs and base workloads to become Healthy, then:
make dev-seed
```

After activation, run the live acceptance gates listed under
[Verification](#verification).

## Data safety

- The Postgres custom resource and the `tdk-dev-data` namespace have
  `Prune=false,Delete=false`. Keep them: ordinary Argo CD pruning or removing
  the Application must not destroy data.
- The former Keto namespace, database, role and credential Secrets are retained
  without a runtime consumer. Do not delete them without an exact inventory and
  separate authorization.
- Do not delete a test tenant's lifecycle marker or task Lease to bypass a
  teardown failure; the marker keeps it retryable.
- Migration branch databases are retained on `dev down` and TTL cleanup.
  Deleting one requires an exact-name inventory and explicit approval: the
  `tadoku-<route>` name, a matching `dev-cli branch database route=<route>`
  marker, owner `tadoku` or `tadoku_owner`, no active connections, and no live
  API/worker route or lifecycle marker using it. Report every mismatch and leave
  it alone. Never use a forced database drop.
- Database or namespace deletion is never an implicit setup or cleanup step.
  Inspect the exact resources and obtain explicit approval for any destructive
  operation. Never run namespace-wide deletion.
- Preserve the shared SQL fixtures in `scripts/dev/seed/`.
- Any future rebuild of the environment needs its own data-disposition
  decision. A previous deletion approval is not permission to erase later data.

## Verification

Offline checks; CI's `verify-dev-base.yaml` runs the harness but not
kubeconform:

```sh
kubectl --context homelab-talos-dev kustomize k8s/dev/base |
  kubeconform -strict -summary -ignore-missing-schemas
node k8s/dev/base/e2e.cjs /tmp/tadoku-base-evidence
```

The harness in `k8s/dev/base/e2e/` runs the real images in Docker and needs no
cluster credentials. It **does not prove** Argo CD sequencing, a failed schema
migration blocking a live rollout, Image Updater commits, ingress and
authentication, or branch isolation. Those remain mandatory live gates after
activation and for tenant lifecycle or migration profile changes; run the gates
in `.dev/acceptance.md`.

## Recovery

| Symptom | Action |
| --- | --- |
| The initial sync waits at the Oathkeeper wave | Run the bootstrap script once the namespaces and operator Secrets exist. |
| Consumers fail after operator credentials rotated | See [Development credentials](development-credentials.md). |
| Resources are healthy but a host serves another workload | Look for competing Ingresses or HTTPRoutes on the canonical hosts. Branch ListenerSets and HTTPRoutes labelled `dev-cli.io/managed-by=dev-cli` in `tdk-dev-routing` are expected. |
| Leaderboards are stale | Reads do not depend on the worker; see [Leaderboard freshness](../tadoku-api/jobs-operations.md#leaderboard-freshness-and-worker-health). |

Do not restart shared services or delete databases as a troubleshooting
shortcut, and do not delete old resources or data without explicit approval.
