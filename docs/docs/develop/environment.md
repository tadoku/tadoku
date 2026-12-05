---
title: Development environment
description: How to install dev-cli and run, open, verify and clean up your branch of Tadoku on the shared Talos development cluster.
---

# Development environment

Read this when you want to run your branch of webv2, webv3, authv2, Tadoku API or its worker
on the shared development cluster, or check that a change works there.

dev-cli deploys live branch overlays to the `homelab-talos-dev` Kubernetes
cluster, beside a shared base that Argo CD keeps running; see
[Development base](../operations/development-base.md). There is no local
Kubernetes cluster to run. `.dev/config.yaml` holds the committed configuration:
hosts, registry and TTL. Always use the `homelab-talos-dev` context for
development kubectl commands. Running a branch beside production is covered in
[Production branches](./production-branches.md);
[Development data](./development-data.md) covers seed data, branch tenants and
migration branches.

## Prerequisites

- Git access to Tadoku and to the private `antonve/dev-cli` repository.
- Go, Bazelisk, Node and pnpm, and kubectl with access to the
  `homelab-talos-dev` context; obtain kube access from the operator.
- Lab network and DNS access, and trust in the Lab CA, including for
  `registry.dev.lab`.

## Install dev-cli

```sh
GOPRIVATE=github.com/antonve/dev-cli go install github.com/antonve/dev-cli/cmd/dev@v0.13.0
dev version  # must print v0.13.0 or later
```

If your Git credentials are SSH-only, rewrite the URL for this one command:

```sh
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=url.git@github.com:.insteadOf \
GIT_CONFIG_VALUE_0=https://github.com/ GOPRIVATE=github.com/antonve/dev-cli \
go install github.com/antonve/dev-cli/cmd/dev@v0.13.0
```

Put `$(go env GOPATH)/bin` or your `GOBIN` on `PATH` and check `command -v dev`
so you do not run an older installation. Stop only your own running loops
before upgrading. Then check the prerequisites:

```sh
git fetch origin main
dev doctor
```

`dev doctor` checks prerequisites only; it deploys nothing and does not test
routing or login.

## Start a branch

Create a feature branch and make your edits before starting the loop. If the
shared fixture accounts are missing, ask the operator to run `make dev-seed`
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

A frontend-only overlay reads and writes its branch tenant through the base
API. Add `--service tadoku-api` when you need to run changed API code. Paper
styleguide has no live overlay; run it with `cd frontend && pnpm paper-styleguide`.

## Open and inspect your branch

In another terminal, in the same checkout:

```sh
dev status --owner alice
dev url --owner alice '/'
dev url --owner alice --host next.tadoku.dev.lab '/admin'
dev url --owner alice --host account.tadoku.dev.lab '/login'
dev logs --owner alice tadoku-api
```

Flags come before positional paths and service names. Open the printed
branch-host link, including for deep links; it keeps navigation across apps on
the same branch, but does not create an overlay or prove readiness. Each
service independently uses its healthy overlay or the base fallback. Sign in on
the branch host to get the branch tenant's session.

### Routing headers

| Header | Meaning |
| --- | --- |
| `X-Dev-Selected` | The requested selection (intent only) |
| `X-Dev-Backend` | The upstream that actually served the request |
| `X-Dev-Proxy-Backend` | The outer Oathkeeper hop, not necessarily the final API |

Check `X-Dev-Backend` before testing overlay behavior: the base can serve
requests for a while after `dev up` prints a link. A frontend-only branch uses
the base API with its branch tenant, so a base backend header alone does not
mean canonical data. For writes, verify `X-Dev-Selected` and the persisted
tenant as well.

### How requests reach your overlay

```text
browser → Envoy edge → Envoy routing Gateway → webv2 / webv3 / authv2
                                             → Oathkeeper → Envoy → Tadoku API
```

The branch hostname wins over any routing header a client supplies. The
development Oathkeeper signs tenant `tadoku/<route>` for a selected branch and
`tadoku/prod` otherwise; see
[Authorization](../architecture/authorization.md). Webv3 and authv2 send
server-side requests through the public branch host; webv2 sends them to the
in-cluster Oathkeeper with `X-Dev-Branch`. Either way an API-only selection also
applies to server-rendered pages.

## Clean up

```sh
dev down --owner alice
```

`dev down` removes only the current owner and branch's overlays and runs the
`tenant-teardown` hook. It does not stop the Argo CD base, and Ctrl-C alone
leaves overlays running. `dev cleanup` and startup clean up expired environments
across owners.

- If teardown fails, its marker and tenant row remain for diagnosis. Rerun
  `dev down`, or `dev cleanup` for expired routes; never force removal of the
  marker.
- Migration branch databases remain after down and TTL cleanup. Deleting one
  requires inspecting its exact name, marker, owner and active connections,
  then separate authorization.
- Never drop the shared `tadoku` or `keto` databases, and never run
  namespace-wide deletion or cleanup.

## Troubleshooting

- For TLS issuance failures, inspect `kubectl --context homelab-talos-dev -n tdk-dev-routing describe certificate <name>`. Certificate readiness is required; fix issuance before retrying `dev up`.
- A branch hostname returning 404 means its environment is not running; check owner, route and status.
- Inspect `dev status`, task logs, route admission and real responses; use
  service-filtered `dev logs` for sync and build errors.
- Backend restarts can briefly return 503 while fallback catches up.
- Without a running `dev up`, replacement pods start from their image, not the
  synced source.
- If an ignored `.dev/config.json` exists next to `.dev/config.yaml`, dev-cli
  rejects the ambiguous defaults. Move it into an override file.
- For a shared-base failure, inspect the Argo CD application and follow
  [Development base](../operations/development-base.md). Do not restart or
  delete shared databases as a troubleshooting shortcut.

## Overrides

Put local overrides in an ignored file and pass it with
`dev <command> --config <path>`.

## Verify a change

`tools/check` runs the checks for your changed paths. For browser verification
on your branch, follow [Verifying changes](./verifying-changes.md). Changes to
routing or synchronization must also pass the live gates in
`.dev/acceptance.md`.

Development cluster access does not authorize publishing or rolling out a
release. dev-cli changes land in the dev-cli repository, not here.
