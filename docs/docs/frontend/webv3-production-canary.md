---
title: Webv3 production canary
description: The signed-in journey that checks Webv3 in production on a schedule, the dispatch-only write check, how they leave the account's activity empty, and where the green or red result is read.
sidebar_position: 3
---

# Webv3 production canary

Read this when you change the production canary or read its result. The
workflow's header names its account, secrets and switch.

The canary checks `https://tadoku.app`, the workflow's `WEBV3_BASE_URL`. A
dispatch can still check `https://next.tadoku.app` through its `host` input.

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

Dispatch it from `main` with the host to check:

```sh
gh workflow run webv3-production-canary.yaml --ref main -f journey=write -f host=https://tadoku.app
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
dispatches of the workflow's `WEBV3_BASE_URL` report; the write check and a
dispatch to the other `host` report nowhere. A red gauge fires
`TadokuWebv3CanaryFailed`, which opens an SRE incident; while Webv2 is still
deployed it reports to the owner and never rolls Webv3 back, and after that it
rolls Webv3 back to the previous image. Setting `WEBV3_CANARY_ENABLED` to
anything else stops the gauges, so silence `TadokuWebv3CanaryStale` first.

## Running it against a branch

From `frontend/`, against a branch tenant you own, with an account that exists
in that tenant (Lab CA trust as in [Local development](webv3.md#local-development)):

```sh
WEBV3_BASE_URL=https://<route>.next.tadoku.dev.lab \
TADOKU_API_URL=https://<route>.tadoku.dev.lab/api/internal \
E2E_READER_EMAIL=<email> E2E_READER_PASSWORD=<password> \
NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/lab-root-ca.crt \
pnpm --filter webv3 exec playwright test e2e/production-canary.spec.ts
```

Run `e2e/production-write-check.spec.ts` the same way for the write check. The
whole suite also runs it, as Dev Reader.
