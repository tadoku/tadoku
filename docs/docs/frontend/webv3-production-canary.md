---
title: Webv3 production canary
description: The signed-in journey that checks Webv3 in production on a schedule, the account and secrets it needs, how it avoids writes, and where its green or red result is read.
sidebar_position: 3
---

# Webv3 production canary

Read this when you change the production canary, create its account or read its
result.

`.github/workflows/webv3-production-canary.yaml` signs in through authv2 on
`WEBV3_BASE_URL` and runs `frontend/apps/webv3/e2e/production-canary.spec.ts`.
[Webv3 cutover runbook](webv3-cutover.md) says when the base URL changes.

## When it runs

The workflow runs hourly, the same interval as the production Image Updater, so
a run follows each sync. It runs Chromium only: WebKit would need apt on every
hourly run, whose failures would page. The
[release gate](../develop/webv3-release-gate.md) runs the same spec in WebKit.

## Account and secrets

| Item | Where | Value |
| --- | --- | --- |
| Account | Production identity, registered on `account.tadoku.app` | A dedicated account that joins no contest and holds no real activity |
| `WEBV3_CANARY_EMAIL` | Secret in the `production-canary` GitHub environment | The account's email |
| `WEBV3_CANARY_PASSWORD` | Secret in the same environment | The account's password |
| `production-canary` | GitHub environment, deployment branches limited to `main` | Holds the secrets above |
| `WEBV3_CANARY_ENABLED` | Repository variable | `true` once the secrets exist |

## No writes

The journey refuses every request that is not a read, except the login POST,
so the account's activity and every standing stay unchanged. Keep it that way.

## Reading the result

| Reader | Source |
| --- | --- |
| Dashboards | `conclusion` of the newest completed run at `GET https://api.github.com/repos/tadoku/tadoku/actions/workflows/webv3-production-canary.yaml/runs?branch=main&status=completed&per_page=1`; `success` is green and anything else is red |
| Alerts | Notify topic `webv3-production-canary`: severity `info` for green and `critical` for red, each linking to the run |
| Homelab alerts | Gauges `tadoku_webv3_canary_success` and `tadoku_webv3_canary_last_run_timestamp_seconds`, sent to the homelab's Alloy gateway after every run that reached a result |

Only the journey's own result reaches the gauges: a run that fails before the
journey, or is cancelled, reports nothing there. A red gauge fires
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
