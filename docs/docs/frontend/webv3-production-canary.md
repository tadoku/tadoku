---
title: Webv3 production canary
description: The signed-in journey that checks Webv3 in production on a schedule, the dispatch-only write check, how they leave the account's activity empty, where the green or red result is read, and what to check when a Webv3 alert fires.
sidebar_position: 3
---

# Webv3 production canary

Read this when you change the production canary, read its result or respond
to a Webv3 alert. The workflow's header names its account, secrets and switch.

The canary checks `https://tadoku.app`, the workflow's `WEBV3_BASE_URL`.

## No writes

The journey refuses every request that is not a read, except the login POST,
so the account's activity and every standing stay unchanged. Keep it that way.

The one exception is the write check,
`frontend/apps/webv3/e2e/production-write-check.spec.ts`. It runs only when
someone dispatches the workflow with `journey: write`, never on the schedule.
It saves one log submitted to no contest, so no contest, yearly or all-time
standing counts it, then deletes it. Its cleanup runs after every attempt, a
failed or timed-out one included, and deletes every log whose description
starts with `production-write-check` among the account's newest 100; the run
then fails, naming the log's ID, if any such log remains. A save still in
flight when the last attempt times out can land after the cleanup has looked:
that run is red without naming the log, and the next write run deletes it. A
write run never reaches the alert gauges or Notify.

Dispatch it from `main`:

```sh
gh workflow run webv3-production-canary.yaml --ref main -f journey=write
```

The workflow keeps one pending run, so a scheduled run that queues behind a
running one replaces a pending dispatch. Check that your dispatch ran.

## Reading the result

Dashboards read the `conclusion` of the newest completed run, dispatches
included, at
`GET https://api.github.com/repos/tadoku/tadoku/actions/workflows/webv3-production-canary.yaml/runs?branch=main&status=completed&per_page=1`;
`success` is green and anything else is red.

Only the journey's own result reaches the workflow's homelab gauges: a run that fails before the
journey, or is cancelled, reports nothing there. Scheduled runs and read
dispatches report; the write check reports nowhere. A result carries the time
its journey finished, so re-running only the report job resends the same result
and adds none. Two red runs in a row fire
`TadokuWebv3CanaryFailed`, which opens an SRE incident that rolls Webv3 back to
the previous image. Setting `WEBV3_CANARY_ENABLED` to anything else stops the
gauges, so silence `TadokuWebv3CanaryStale` first.

## When a Webv3 alert fires

The Webv3 alerts open an SRE incident that investigates and reports to the
owner with its evidence. A Webv3 5xx burst, or two red canary runs in a row,
rolls Webv3 back to the previous image automatically; the homelab repository's
Tadoku web alerts runbook has the rollback. The previous image is the only
fallback, so a fault it shares needs a forward fix.

- **Check Tadoku API's health first.** An API outage or slowdown makes
  Webv3's pages answer 503 ([status codes](webv3-status-codes.md)). The burst
  alert leaves those out during a full API outage, but a partial outage or
  slowdown can still fire `TadokuWebv3ServerErrorBurst` for a healthy Webv3
  release.
- **A red canary.** Check that its `WEBV3_BASE_URL` is `https://tadoku.app`.
- **A save that answers 403.** A `/_serverFn/` POST that answers 403
  `Forbidden` points at the same-origin check: it accepts only an `Origin`
  equal to `TADOKU_WEB_URL`'s scheme plus the `Host` header Webv3 receives, and
  a `Sec-Fetch-Site` of `same-origin` when the browser sends one. Check that the
  route does not rewrite the `Host` header and that `TADOKU_WEB_URL` uses
  `https`.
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

The alerts and the investigation rely on these production settings; keep them:

- `tadoku.app` stays on the `frontend-webv3` HTTPRoute, under that name:
  `TadokuWebv3ServerErrorBurst` reads that route's edge access logs.
- The tadoku HTTPS listeners and the internal Gateway keep an incoming
  `X-Request-Id`, or Webv3's and Tadoku API's log lines will not join on
  `correlation_id`; see [Webv3 server logs](webv3-server-logs.md).
- Webv3 runs one replica. Its PodDisruptionBudget allows one eviction
  (`maxUnavailable: 1`), so a node drain can interrupt service. During a
  rollout the Deployment waits for the new pod to become available before
  retiring the old one, which has a five-second `preStop` delay. If the new
  pod then loses readiness, no replica can serve requests.

## Running it against a branch

From `frontend/`, against a branch tenant you own, with an account that exists
in that tenant (Lab CA trust as in [Local development](webv3.md#local-development)):

```sh
WEBV3_BASE_URL=https://<route>.next.tadoku.lab \
TADOKU_API_URL=https://<route>.tadoku.lab/api/internal \
E2E_READER_EMAIL=<email> E2E_READER_PASSWORD=<password> \
NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/lab-root-ca.crt \
pnpm --filter webv3 exec playwright test e2e/production-canary.spec.ts
```

Run `e2e/production-write-check.spec.ts` the same way for the write check. The
whole suite also runs it, as Dev Reader.
