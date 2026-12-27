---
title: Development environment
description: How to install dev-cli and run, verify and clean up your branch of Tadoku in the Tadoku development namespaces of the shared homelab production cluster.
---

# Development environment

Read this when you want to run your branch of webv3, authv2, Tadoku API or its worker
in the Tadoku development namespaces (`tdk-dev-*`) of the shared homelab production
cluster (`homelab-talos-prod`), or check that a change works there.

Running a branch beside production is covered in
[Production branches](./production-branches.md);
[Development data](./development-data.md) covers seed data, branch tenants and
migration branches.

## Prerequisites

- Git access to Tadoku and to the `antonve/dev-cli` repository.
- Go, Bazelisk, Node and pnpm, and kubectl with access to the
  `homelab-talos-prod` context; obtain kube access from the operator. That access
  covers only the Tadoku development namespaces (`tdk-dev-*`) of the shared cluster.
- Lab network and DNS access, and trust in the Lab CA, including for
  `registry-dev.lab`.

## Install dev-cli

Run `scripts/dev/install-dev-cli.sh`; `--help` explains what it does. Then check
the prerequisites:

```sh
git fetch origin main
dev doctor
```

`dev doctor` checks prerequisites only; it deploys nothing and does not test
routing or login.

## Start a branch

Create a feature branch and make your edits before starting the loop. If the
shared fixture accounts are missing, ask the operator to run `make dev-seed EXECUTE=1`
(see [Seed data](./development-data.md#seed-data)).

```sh
dev up --owner alice
```

Keep this terminal running. Go edits rebuild and restart the binary in its pod;
a failed compilation keeps the last working process running.

**Owner** is a stable label for a developer or worktree, not authentication.
Use a different owner for each checkout you run at the same time. The `make`
wrappers read `DEV_OWNER`, for example `DEV_OWNER=alice make dev-up`.

### Which services start

dev-cli starts overlays only for deployables whose Bazel sources changed
relative to the merge base with `origin/main`, including uncommitted edits;
`.dev/frontend.bzl` defines each frontend's source set. Unknown paths select
every deployable. Discovery happens once at startup: restart the loop to add a
service.

tadoku-email has no live updates: restart the loop after editing it. Its
overlay has no Service or route, and the NetworkPolicy in
`k8s/dev/base/services/tadoku-email.yaml` admits only worker Pods; see
`services/tadoku-email/BUILD.bazel` for its deployable.

## Routing headers

`scripts/dev/probe-route --help` explains the `X-Dev-*` routing headers; run it
before testing overlay behavior or writing.

## Clean up

```sh
dev down --owner alice
```

- If teardown fails, its marker and tenant row remain for diagnosis. Rerun
  `dev down`, or `dev cleanup` for expired routes; never force removal of the
  marker.
- Migration branch databases remain after down and TTL cleanup; see
  `scripts/dev/branch-db --help` before deleting one.
- Never drop the shared `tadoku` or `keto` databases, and never run
  namespace-wide deletion or cleanup.

## Troubleshooting

- For TLS issuance failures, inspect `kubectl --context homelab-talos-prod -n tdk-dev-routing describe certificate <name>`. Certificate readiness is required; fix issuance before retrying `dev up`.
- A branch's bare host serves only `/api/internal`, so its `/` returns 404.
  Open Webv3 with `dev url --owner <owner> --host next.tadoku.lab '/'`; if
  that also returns 404, check the owner, `dev status` and route admission.
- Inspect `dev status`, task logs, route admission and real responses; use
  service-filtered `dev logs` for sync and build errors.
- Backend restarts can briefly return 503 while fallback catches up.
- Webv3 and Authv2 previews run below the default Pod priority
  (`tadoku-dev-preview`). On a full cluster the scheduler can evict a preview.
  Its replacement stays Pending until there is room. After three failed health
  checks the branch host serves the development base, so your changes can
  disappear even though the page loads. Check `readyReplicas` in `dev status`.
  The response's `X-Dev-Backend` header tells you which service answered.
  At startup, `dev up` gives the frontend Pod 90 seconds to reach `Running`,
  including creation time. If no worker has enough memory, the Pod stays
  Pending and the wait can time out with `kubectl … wait pod …: signal: killed`.
  The timeout leaves the Pod behind. Run `dev down --owner <owner>` with the
  same branch and owner to remove it. Take down unused previews you own to free
  capacity before retrying `dev up`.
- Without a running `dev up`, replacement pods start from their image, not the
  synced source.
- For a shared-base failure, inspect the Argo CD application and follow
  [Development base](../operations/development-base.md). Do not restart or
  delete shared databases as a troubleshooting shortcut.

## Verify a change

`tools/check` runs the checks for your changed paths. For browser verification
on your branch, follow [Verifying changes](./verifying-changes.md). Changes to
routing or synchronization must also pass the live gates in
`.dev/acceptance.md`.

Development namespace access does not authorize publishing or rolling out a
release. dev-cli changes land in the dev-cli repository, not here.
