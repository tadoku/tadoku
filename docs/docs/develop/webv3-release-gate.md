---
title: Webv3 release gate
description: How a Webv3 image reaches the prod tag only after the credentialed browser suite passes on a development branch tenant, its runner and credentials, dry runs and what blocks a release.
---

# Webv3 release gate

Read this when a Webv3 release is blocked, when you run a gate dry run, or when you change `.github/workflows/build-frontend-webv3.yaml`, `scripts/webv3-release-gate.sh` or the gate's runner.

On `main`, `build-frontend-webv3.yaml` tags `prod` only on an image digest
that passed `pnpm --filter webv3 test:e2e` against a real Tadoku API, with
Dev Reader and Dev Admin, on a fresh development tenant. The jobs and their
conditions are in the workflow; the gate's steps (`deploy`, `test`, `verify`,
`down`) are in `scripts/webv3-release-gate.sh`.

- A `workflow_dispatch` gates `latest`, not `main`'s head, because `main`'s
  head often publishes no Webv3 image.
- Development follows `latest`, so a bad candidate runs on the shared
  development base before the gate has tested it.
- The gate deploys only `tadoku-api` on its branch: frontend overlays need
  `kubectl exec`, which the gate's ServiceAccount may not do. The branch's
  Webv3 host is served by the base.
- The skip allowlist at the top of the script holds only tests that need an
  environment no branch tenant has.
- The report records typed values and the repository is public, so the
  fixture file holds only development fixture identities.

## Blocked releases

A blocked release fails the promote job and leaves `prod` unchanged. If the
gate job sits queued, no runner picked it up; GitHub fails it after 24 hours,
and later runs wait behind it. To release a blocked commit, fix the cause and
use **Re-run failed jobs** on the push's run, which re-tests the same digest,
or merge a fix. A re-run can only re-gate an image its commit already
published: when a push failed before the image was pushed, that commit needs a
new push to `main` that touches one of the workflow's watched paths.

The suite and the branch tenant's API come from the workflow's revision, which
can be newer than the commit that built `latest`. Production may still run an
older API, so a Webv3 change that needs an API change production does not have
yet can pass the gate.

## Dry runs

A `workflow_dispatch` with `dry_run` checked (the default) reports the
decision without moving `prod`; `force_failure` shows a blocked release. The
script's header describes running it by hand; also set `NODE_EXTRA_CA_CERTS`
to the Lab CA.

## Runner and credentials

The gate drives dev-cli on `homelab-talos-dev` and opens branch hosts that only
the homelab reaches. The `tadoku-release-gate` runner set is defined in the
homelab repository's runner runbook: it admits only this workflow's runs from
`main`, runs no Docker daemon and has limited egress. The runner image must
trust the Lab CA in its system bundle and in the `runner` user's NSS database,
because Chromium ignores `NODE_EXTRA_CA_CERTS`.

The runner set mounts `kubeconfig` and `fixtures.env` for the whole job, so any
step could read them; scoping `KUBECONFIG` only prevents accidental use. The
real limits are that only reviewed code on `main` runs on this runner and that
the ServiceAccount is namespaced, with no Secrets and no `pods/exec`. It can
create branch ListenerSets and certificates in `tdk-dev-routing`; the platform
admission policy protects the canonical routes and limits certificate requests
to branch hostnames.
