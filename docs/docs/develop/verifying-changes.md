---
title: Verifying changes
description: How to prove a Tadoku change works in the development environment, how to run the pre-PR checks and where the evidence rules live.
sidebar_position: 3
---

# Verifying changes

Read this when you need to show that a change works before asking for review.

Proof is the user action, the visible result, any persisted or downstream
effect, and the empty, failure or permission state the change could break.
The feature map in `.agents/skills/verify-tadoku/references/features/README.md`
lists the journeys for each area; agents follow the verify-tadoku skill.

## Run it in the development environment

Start a dev-cli branch overlay as described in
[Development environment](./environment.md), then drive the journey in a
real browser through the printed `dev url` links. Keep the real login,
frontend, gateway and API path: no mocked API, injected identity or auth bypass.

- Before a write, run `scripts/dev/probe-route` against your branch API host;
  its `--help` says when to add `--api-overlay`.
- Accounts belong to your branch tenant. Use its fixture accounts or
  disposable accounts you own without changing canonical credentials or roles.
  Change only your tenant's roles and Flipt namespace.

Changes to dev-cli routing or synchronization must also pass the gates in
`.dev/acceptance.md`.

## Checks before a pull request

For a TLA+ model, confirm each new property fails against a deliberate bug
as described in [TLA+ models](../tadoku-api/formal-specs.md#write-a-model).

When a TypeScript service's `package.json` changes, run `pnpm install` at the
repository root and commit `pnpm-lock.yaml`.

For tenant image, overlay or lifecycle changes, `verify-dev-base.yaml` runs the
disposable base proof. No workflow validates the rendered base, so also run:

```sh
kubectl --context homelab-talos-dev kustomize k8s/dev/base |
  kubeconform -strict -summary -ignore-missing-schemas
```

Complete the applicable live gates in `.dev/acceptance.md`.
