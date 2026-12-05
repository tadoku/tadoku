---
title: HTTP email gateway fixture
description: Verify cookie and bearer routing through checksum-pinned Oathkeeper, local identity accounts and the real Tadoku API router, including rendered production gateway rules.
sidebar_position: 6.5
---

# HTTP email gateway fixture

Read this when changing or running the HTTP E2E email gateway fixture or checking
rendered Oathkeeper rules against disposable local services. General fixture rules
are in [HTTP end-to-end tests](./http-e2e.md).

`TestEmailGatewayCookieAndBearer` in `services/tadoku-api/e2e/email_gateway_test.go`
runs the real gateway, router and JWT signing against local services; its
`check` calls are the list of assertions. The second router for the
wrong-deployment case is test-only; no test route is added to production.

To check production routing, render the paired GitOps checkout's Oathkeeper
chart into a scratch file and pass its absolute path through
`TADOKU_TEST_EMAIL_GATEWAY_RENDER`. The render must include the public
`tadoku.app` identity rule, preview identity rules, email rules and the
callback configuration; without the public identity rules, gateway login fails.
Rendering activates nothing in any deployment. Only listener and upstream
addresses, ports, signing keys and the callback bearer may be rewritten; keep
matching, authenticators, mutators and logging as rendered.

```sh
eval "$(tools/test-services.sh up)"
helm template oathkeeper oathkeeper --repo https://k8s.ory.sh/helm/charts \
  --version 0.60.1 --namespace tdk-prod-oathkeeper \
  --values "$GITOPS_CHECKOUT/platform/oathkeeper/values.yaml" > "$SCRATCH/oathkeeper.yaml"
TADOKU_TEST_EMAIL_GATEWAY_RENDER="$SCRATCH/oathkeeper.yaml" \
  bazel test //services/tadoku-api/e2e:e2e_test \
  --test_filter=TestEmailGatewayCookieAndBearer --cache_test_results=no --test_output=all
```

This check deploys nothing and does not replace public branch-host
verification after the rules are released.
