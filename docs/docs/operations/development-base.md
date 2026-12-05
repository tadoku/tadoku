---
title: Development base
description: How Argo CD runs the always-on Tadoku development base on homelab-talos-dev, and how operators bootstrap, migrate, verify and recover it.
---

# Development base

Read this when you operate the Argo CD development base in `k8s/dev/base/`:
first activation, credentials, migrations, image updates, worker ownership or
recovery.

`k8s/dev/base/` is exclusively for the `homelab-talos-dev` cluster. Production is deployed from a
private repository and is not affected by these manifests. To run and verify
your own branch, use [Development environment](../develop/environment.md)
instead.

## Topology

`kubectl kustomize k8s/dev/base` renders the namespaces and workloads. Ordinary
branches use their own test tenant, `tadoku/<route>`, in the base `tadoku`
database, isolated by row-level security; migration branches get their own
database, see [Migration branches](../develop/development-data.md#migration-branches).

## Images and Image Updater

- The repository's existing CI publishes the GHCR runtime and migration images.
  Do not add another build or push pipeline.
- The development Image Updater writes immutable digests back to
  `k8s/dev/base/kustomization.yaml`. The `image-list` annotation of the homelab
  repository's `tadoku-dev` Argo CD Application
  (clusters/talos/dev/root/tadoku-dev.yaml) owns the tag selections. Change
  them there; Image Updater reverts a selection edited only in the
  Kustomization.
- Hook migration images need Image Updater's `force-update`, because successful
  Jobs are removed from the live resource list.

## Frontend start adapter

`k8s/dev/base/frontend-start.cjs` supplies development runtime endpoints to the
CI-published Webv2 standalone image, whose build-time URLs are frozen. It is a
deployment adapter, not a source-sync server or reusable CLI runtime. See
[Authv2](../frontend/authv2.md) for the account frontend.

## Identity session callback

[Identity gateway configuration](identity-gateway.md) covers private SSR and
activation.

## Development email

Manifests alone do not prove a cluster sends no email: confirm the worker Pods
restarted with `WORKER_EMAIL_ENABLED=false`.

## Email renderer

`tadoku-email` runs in `tdk-dev-tadoku-email` with a Service on port 80 and no
route. Its NetworkPolicy admits only base and dev-cli branch worker Pods from
`tdk-dev-tadoku-api`, on port 8080, to every Pod in the namespace. Image Updater
does not track its `latest` image yet, so a new publication reaches the base
only when its Pod restarts. Base and branch workers render through this Service
with `WORKER_EMAIL_RENDERER_URL`.

## Automatic migrations

Full Argo CD syncs apply the resources in the order of their
`argocd.argoproj.io/sync-wave` annotations.

- A failed migration Job prevents the later application waves from starting.
  Existing healthy application replicas are not deleted.
- A failure does not authorize a database reset, schema downgrade or rollback.
  Fix forward and run another full sync. If a Tadoku API migration left
  `schema_migrations` dirty, follow
  [Database migration recovery](./migration-recovery.md).
- **Never use selective resource sync to release an application**: it skips
  Argo CD hooks. Do not configure `ApplyOutOfSyncOnly=true`.

## Credentials

[Development credentials](development-credentials.md) covers generated database
roles, Secret bootstrap, provider keys and rotation.

## Activation and bootstrap

`scripts/dev/activate-base.sh --help` covers first activation and rebuilds:
approval, the competing-route inventory, the full sync, bootstrap, seed and the
live acceptance gates.

## Data safety

- The former Keto namespace, database, role and credential Secrets are retained
  without a runtime consumer. Do not delete them without an exact inventory and
  separate authorization.
- Do not delete a test tenant's lifecycle marker or task Lease to bypass a
  teardown failure; the marker keeps it retryable.
- Migration branch databases are retained on `dev down` and TTL cleanup;
  `scripts/dev/branch-db --help` covers inventory and deletion.
- Database or namespace deletion is never an implicit setup or cleanup step.
  Inspect the exact resources and obtain explicit approval for any destructive
  operation. Never run namespace-wide deletion.
- Preserve the shared SQL fixtures in `scripts/dev/seed/`.

## Verification

CI's `verify-dev-base.yaml` runs the offline harness, and
`verify-dev-base-static.yaml` validates the rendered base with kubeconform:

```sh
node k8s/dev/base/e2e.cjs /tmp/tadoku-base-evidence
```

The harness in `k8s/dev/base/e2e/` runs the real images in Docker and needs no
cluster credentials. It **does not prove** Argo CD sequencing, a failed schema
migration blocking a live rollout, Image Updater commits, ingress and
authentication, or branch isolation. Those remain mandatory live gates after
activation and for tenant lifecycle or migration profile changes; run the gates
in `.dev/acceptance.md`.

## Recovery

`scripts/dev/base-doctor.sh --help` lists each symptom, the read-only check
for it and the recovery action.
