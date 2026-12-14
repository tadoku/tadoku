---
title: Webv3 release gate
description: Which API revision the Webv3 release gate tests, and its runner and credentials.
---

# Webv3 release gate

Read this when a Webv3 release is blocked, when you run a gate dry run, or when you change `.github/workflows/build-frontend-webv3.yaml`, `scripts/webv3-release-gate.sh` or the gate's runner. `scripts/webv3-release-gate.sh --help` and
`.github/workflows/build-frontend-webv3.yaml` describe what the gate runs, its
dry runs and how to release a blocked commit.

## API revision

The suite and the branch tenant's API come from the workflow's revision, which
can be newer than the commit that built `latest`. Production may still run an
older API, so a Webv3 change that needs an API change production does not have
yet can pass the gate.

## Runner and credentials

The gate drives dev-cli in the Tadoku development namespaces of the shared
homelab production cluster (`homelab-talos-prod`) and opens branch hosts that only
the homelab reaches. The `tadoku-release-gate` runner set is defined in the
homelab repository's runner runbook: it admits only this workflow's runs from
`main`, runs no Docker daemon and has limited egress.

The runner set mounts `kubeconfig` and `fixtures.env` for the whole job, so any
step could read them; scoping `KUBECONFIG` only prevents accidental use. The
real limit is that the ServiceAccount, which the homelab repository defines, is
namespaced, with no Secrets and no `pods/exec`. It can
create branch ListenerSets and certificates in `tdk-dev-routing`; the platform
admission policy protects the canonical routes and limits certificate requests
to branch hostnames.
