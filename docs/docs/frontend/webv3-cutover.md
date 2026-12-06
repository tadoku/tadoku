---
title: Webv3 cutover runbook
description: How tadoku.app moves from Webv2 to Webv3 after the flagged release, what to change in production before and during the host switch, how to verify it and how to roll it back.
sidebar_position: 3
---

# Webv3 cutover runbook

Read this before you prepare, run or roll back the switch of `tadoku.app` from
Webv2 to Webv3, or when a Webv3 alert fires after it.

The production manifests live in the maintainer's GitOps repository; every step
there is a reviewed pull request that Argo CD syncs. Never change production by
hand. `scripts/ops/webv3-cutover --help` lists the phases, the host switch, the
rollback and the read-only checks between their steps.

## Flagged release

Grow the `release-webv3-access` segment until its accounts use Webv3 without
problems. Keep the `release-webv3` flag through and after the switch: it is the
fastest way to send accounts back to Webv2 in a rollback.

## Before the switch

- **Replicas and disruption budget.** Webv3 runs two replicas spread across
  nodes, with a PodDisruptionBudget of `minAvailable: 1` and a 5-second
  `preStop` delay. Keep all three while Webv3 serves `tadoku.app`.
- **Environment.** Production already sets `TADOKU_WEB_URL=https://tadoku.app`,
  and `TADOKU_API_URL` points at in-cluster Oathkeeper, so server-side API
  calls bypass the edge's rate limits and access logs. Nothing else changes;
  [Webv3 production container](webv3-container.md) lists the variables.
- **Health checks.** Webv2 answers `/api/health`; Webv3 answers `/healthz`.
  After the switch, `https://tadoku.app/api/health` reaches Webv3 and answers
  404. Point every monitor or probe of that path at `/healthz` in the same change.
- **Request IDs.** The tadoku HTTPS listeners and the internal Gateway must keep
  an incoming `X-Request-Id`, or Webv3's and Tadoku API's log lines will not
  join on `correlation_id`; see [Webv3 server logs](webv3-server-logs.md).

## Host switch

- **Route order.** While both HTTPRoutes are attached to `tadoku.app`, Envoy
  Gateway sends its traffic to the older admitted route on `https-apex`;
  compare their `creationTimestamp`. D31, the Webv2 retirement plan's
  rollback of the host to Webv2, was made to dogfood Webv3 longer, not for a
  defect. It recreated `frontend-webv2`, so `frontend-webv3` is
  now the older route, and attaching it to `https-apex` moves the traffic.
- Add `tadoku.app` and the `https-apex` listener to the `frontend-webv3`
  HTTPRoute. Keep the route's name: the `TadokuWebv3ServerErrorBurst` alert
  reads the edge access logs of the `frontend-webv3` HTTPRoute, so
  `tadoku.app` must stay on it. The Oathkeeper HTTPRoute keeps serving
  `/api/internal`, a longer path prefix.
- **No edge `X-Robots-Tag` header.** The `frontend-webv3` HTTPRoute must
  not set `X-Robots-Tag`: HTTPRoute filters cannot match a hostname, so with
  `tadoku.app` on the same route every page would be noindex. Webv3 itself
  marks other hosts noindex; see
  [headers, indexing and sharing](webv3-indexing.md).

Leave the `www.tadoku.app` redirect, the account host and the `admin.tadoku.app`
redirect to `next.tadoku.app/admin` as they are.

## Verify

- **A write on `tadoku.app`.** Signed in on `https://tadoku.app` with your own
  account, not the canary's, save a log without adding it to a contest and then
  delete it; the scheduled canary checks `tadoku.app` but never writes, and its
  dispatch-only write check is in
  [Webv3 production canary](webv3-production-canary.md). A save whose `/_serverFn/`
  POST answers 403 `Forbidden` points at the same-origin check: it accepts only an `Origin`
  equal to `TADOKU_WEB_URL`'s scheme plus the `Host` header Webv3 receives, and
  a `Sec-Fetch-Site` of `same-origin` when the browser sends one. Check that the
  route does not rewrite the `Host` header and that `TADOKU_WEB_URL` uses
  `https`.
- **A Webv2 tab opened before the switch.** Before the host switch step that
  moves the traffic (step 1 while `frontend-webv3` is the older route; see
  `scripts/ops/webv3-cutover --help`), open a Webv2 tab on `tadoku.app`,
  signed out or with an account outside the `release-webv3-access` segment,
  since Webv2 sends accounts in it to `next.tadoku.app`. After that step, reload
  it: it must show Webv3. Before a reload such a tab keeps rendering
  Webv2 pages it already loaded; a link to a page it has not loaded gets a 404
  for its `/_next/static/*` script and falls back to a full load on Webv3.

## Rollback

The rollback steps are in `scripts/ops/webv3-cutover --help`. They need Webv2
still deployed at its last image, so do not retire it while a rollback is
possible. If Webv3 itself is at fault, also empty the `release-webv3-access`
segment, or flagged accounts are sent back to it.

## When a Webv3 alert fires

The Webv3 alerts open an SRE incident that investigates and reports to the
owner with its evidence. While Webv2 is still deployed, none of them rolls
Webv3 back, and the owner decides whether to roll back a broken release; after
that, a Webv3 5xx burst or a red canary rolls Webv3 back to the previous image
automatically.

- **Check Tadoku API's health first.** An API outage makes Webv3's pages answer
  503 ([status codes](webv3-status-codes.md)), which fires
  `TadokuWebv3ServerErrorBurst` for a healthy Webv3 release.
- **A red canary.** Check that its `WEBV3_BASE_URL` names the host Webv3 serves
  for everyone.
- **A gateway 504 with no Webv3 log line.** Nothing on the production path times
  out within Webv3's 8-second upstream deadline, so a 504 with no
  `upstream_failure` or `ssr_error` line means Webv3 did not answer the edge, not
  that the deadline was skipped. Read that request's edge access log: `UT` means
  the edge gave up on Webv3, so read Webv3's stderr, where framework errors go,
  around that time; `UC` means an established connection to the pod was
  terminated, so check restarts, OOM kills and rollouts at that time; `UF` means
  the edge could not establish a connection to the pod, so read the line's
  `upstream_transport_failure_reason` and `response_code_details`, such as a
  refused connection or a TLS error, and the pod's readiness and endpoints; a 504
  on the API route means the API timed out,
  which Webv3 logs as an `http_status` 504. A single one is noise; take a pattern
  to the API owners with the request ID.

## After the rollback window

- Removing Webv2's service directory from the GitOps repository ends the
  rollout and turns on automatic rollback.
- Redirect `next.tadoku.app` with a route of its own: move `next.tadoku.app`
  and the `https-next` listener off the `frontend-webv3` HTTPRoute onto a new
  HTTPRoute for `next.tadoku.app` only, whose rule answers a `301` to
  `tadoku.app` as the `www-redirect` route does. Keep `frontend-webv3`, under
  that name, as the `tadoku.app` backend route; a redirect on it would send
  `tadoku.app` to itself.
