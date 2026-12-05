---
title: Webv3 production canary
description: The signed-in journey that checks Webv3 in production on a schedule, the account and secrets it needs, how it avoids writes, and where its green or red result is read.
sidebar_position: 3
---

# Webv3 production canary

Read this when you change the production canary or read its result. The
workflow's header names its account, secrets and switch.

## No writes

The journey refuses every request that is not a read, except the login POST,
so the account's activity and every standing stay unchanged. Keep it that way.

## Reading the result

Dashboards read the `conclusion` of the newest completed run at
`GET https://api.github.com/repos/tadoku/tadoku/actions/workflows/webv3-production-canary.yaml/runs?branch=main&status=completed&per_page=1`;
`success` is green and anything else is red.

Only the journey's own result reaches the workflow's homelab gauges: a run that fails before the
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
