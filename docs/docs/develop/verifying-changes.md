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

- Before a write, check `X-Dev-Selected` on the API response for your route.
  A frontend-only branch uses the base API with its branch tenant; require an
  overlay `X-Dev-Backend` only when verifying changed API code. Confirm the
  persisted tenant when proving isolation. Use the matching branch app API host for authv2
  or Webv3 admin writes as well as the branch frontend hostname.
- Accounts belong to your branch tenant. Use its fixture accounts or
  disposable accounts you own without changing canonical credentials or roles.
  Change only your tenant's roles and Flipt namespace.
- Finish with `dev down` for your owner.

Changes to dev-cli routing or synchronization must also pass the gates in
`.dev/acceptance.md`.

## Checks before a pull request

Run `tools/check`; it runs the CI checks that apply to the paths you changed.
For a TLA+ model, also confirm each new property fails against a deliberate bug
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

## Evidence on the pull request

Record the tested commit, the steps, and expected versus actual results, and
name anything unverified. A UI change shows its changed states before and after,
uploaded to the PR description with `gh pr edit <number> --attach`. If the code
changes after recording, rerun the affected checks or label the evidence with
the commit it proves.
