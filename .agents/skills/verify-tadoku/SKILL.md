---
name: verify-tadoku
description: Verify Tadoku application changes with real browser journeys on dev-cli branch overlays, and on production branch hosts when asked. Use for frontend/backend live edits, routing checks, screenshots and verification handoffs; not production deployment or environment bootstrap.
---

# Verify Tadoku

Run commands from the repository root unless stated otherwise. This skill grants
no access and does not override `AGENTS.md`. It adds what verification needs on
top of [Development environment](../../../docs/docs/develop/environment.md) and
[Development data](../../../docs/docs/develop/development-data.md).

## Choose the proof

Read the [feature index](references/features/README.md), then the relevant area.
Identify the user action, expected visible result, persistence or downstream
effect, and the failure, empty or permission state the change could break. A
successful build or HTTP 200 alone is not proof.

Use the existing dev-cli, browser automation and repository tests. Do not invent
another router, wrapper CLI, fixture service or authentication bypass; preserve
the real login → frontend → gateway → API path. Choose the affected journeys
rather than the entire inventory.

## Start the changed code

Start the branch with the [dev-cli skill](../dev-cli/SKILL.md), then:

- Do not use `--no-watch` for live-update verification, and do not hand-maintain
  a service catalog from the feature map.
- Add an API overlay only when the changed API code is part of the proof.
- For migrations, follow the migration gates in
  [acceptance](../../../.dev/acceptance.md). Keep the retained database;
  verification implies no approval to remove it.
- If lab networking, DNS, CA trust, cluster access or the base is broken, report
  the failing check; do not bootstrap credentials, restart shared services,
  change Argo resources or substitute production.
- Use separate browser contexts for different identities; each branch tenant has
  its own accounts and session cookie.

## Drive and observe

- Use the product's browser tool with labels, roles and visible navigation.
  Inspect the rendered page and relevant network responses; do not invoke
  internal React handlers or mock the API to claim an E2E pass.
- Before writes, run `scripts/dev/probe-route --route <route> <api-url>` on the
  branch API host (`--api-overlay` when verifying changed API code) and stop if
  it fails. It does not prove isolation: verify the persisted tenant when
  testing routing.
- Exercise the relevant feature-map steps, including a reload or second view for
  persisted changes. Keep writes, role changes and Flipt changes in your branch
  tenant and its `test/tadoku_<route>` namespace; use its fixture or owned
  disposable accounts, never canonical credentials or roles.
- For frontend edits, keep the page mounted, edit again and prove HMR without
  navigation, with an unchanged Pod UID and image. A `paper-ui` edit reloads
  Webv3 instead. Wait for the reload and repeat the interaction, as
  [Branch routing](../../../docs/docs/frontend/webv3.md#branch-routing)
  describes. For Go edits, observe the rebuild, restart and readiness, then
  exercise the changed behavior.
- Destructive reset or reseed suites use disposable local databases, never the
  shared development server. The [authv2 browser smoke](../../../frontend/apps/authv2/e2e/README.md)
  covers account journeys against an owned branch tenant. Report skipped tests
  instead of claiming full coverage.

If the wrong backend, auth failure, missing data or sync error blocks proof,
capture status and scoped logs first. Fix within the assigned change or report the
exact unmet prerequisite; do not broaden access or erase data to make a check pass.

## Production branch hosts

Verify on production branch hosts only when asked to verify a branch the
maintainer deployed. [Production branches](../../../docs/docs/develop/production-branches.md)
describes the images and access (`dev url` and the deploy comment give the
hosts), and
[Pull-request deploys](../../../docs/docs/develop/pull-request-deploys.md)
describes the `deploy` label. Never run `dev up`, `task`, `down` or `cleanup`
with the production configuration, and never add or remove the `deploy` label
unless told to.

- For a pull request, read the sticky comment beginning
  `<!-- tadoku-pr-branch -->` (`gh pr view <number> --comments`). Verify only
  when its state is `live` for the commit you are proving. A code change needs a
  new pushed commit.
- Pull-request branches have no test accounts. With an API overlay, register a
  disposable account on its account host, or use accounts the maintainer
  provides. Without one, verify only anonymous behavior and report signed-in
  journeys unverified. Never automate with a production account.
- Prove an overlay result through `X-Dev-Backend`; a base backend means
  production served the request. Write only through the branch API overlay;
  never write through the production API.
- Crop or omit anything that shows a real user. Report residual data instead of
  removing it.

## Evidence and cleanup

Retain evidence outside source as [Publishing PR evidence](references/pr-evidence.md)
describes, and follow it for PR verification. Capture trigger and outcome, not
merely a loaded page.

When finished, run `dev down` from the same checkout and owner, then require the
branch URL to stop serving and its HTTPRoutes, ListenerSet, Certificate and TLS
Secret to be gone. Do not drop databases or PVCs or run namespace-wide cleanup;
`dev cleanup` reaches other owners. Stop only the port-forwards and browsers you
started. If the environment stays running, hand off as the dev-cli skill
describes. Update the relevant feature map in the same PR when a route,
precondition or behavior changes.
