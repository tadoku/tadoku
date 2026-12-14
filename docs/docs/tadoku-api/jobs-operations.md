---
title: Operate jobs and the worker
description: Worker health and leaderboard freshness, running jobs on a development branch, successful-job retention, expired credential removal, and inspecting and replaying retained jobs.
sidebar_position: 5.1
---

# Operate jobs and the worker

Read this when checking worker health or leaderboard freshness, running jobs
on your development branch, or inspecting, replaying or expiring stored job
rows. [Jobs and worker](./jobs.md) covers defining, publishing and handling
jobs.

## Leaderboard freshness and worker health

Unfiltered leaderboards are cached in Valkey under a per-board version that
deferred triggers in PostgreSQL raise on every write a board reads. A served
board therefore reflects every write committed before the read began, without
the worker, and a lost cache key is only a miss. Each API process keeps the
production boards it read from Valkey and serves later reads of the same
version from memory, because Upstash bills every command a Lua script runs.
`services/tadoku-api/spec/tla/LeaderboardCache.tla` models the read path.
Production's Valkey is Upstash, configured
outside this repository, with eviction off.

The worker's `/readyz` does not check Valkey or mean that every job succeeded.
Watch the [worker metrics](./worker-configuration.md#worker-metrics): pending
jobs and oldest due age show delayed work, failed jobs show terminal failures,
and unsupported-job gauges show work this worker cannot claim. The backlog
gauges refresh every fifteen seconds.

## Run jobs on your development branch

To check the worker's readiness and metrics, forward its private ports:

```sh
pod=$(kubectl --context homelab-talos-prod -n tdk-dev-tadoku-api get pod \
  -l dev-cli.io/owner=alice,dev-cli.io/service=tadoku-worker -o name)
kubectl --context homelab-talos-prod -n tdk-dev-tadoku-api port-forward "$pod" 8000:8000 9090:9090
curl -s -o /dev/null -w '%{http_code}\n' localhost:8000/readyz
curl -s localhost:9090/metrics | grep '^tadoku_worker_'
```

To replay a failed job in your tenant, run the
[replay command](#inspect-and-replay-retained-work) in your branch's worker pod
with `--tenant tadoku/<route>`; that pod already connects to the database your
branch uses. A frontend-only branch has no worker; run it in the base worker
pod instead.

## Successful-job retention

Record important completion evidence before successful history expires. A
missing completed row is not proof that an effect never ran.

## Inspect and replay retained work

Run `tadoku-worker inspect` and `tadoku-worker replay` in the worker
container, where the binary is `/tadoku-worker`; `/tadoku-worker --help` lists
the commands and each one's `--help` is its procedure. In production only the
owner runs them; agents do not exec into production pods.

- Replaying a failed `email.send.v1` job can deliver a message the provider
  already accepted. It renders an email that has no content, and in a tenant
  that holds its mail it holds the email without sending. Check the email's
  status as well as the job's; see
  [Retained email](./email.md#render-on-the-first-send-attempt).
- An invalid payload remains invalid on replay; repair requires its own
  reviewed procedure, not repeated replay or a name change.

## Retained email maintenance

Email retention periods are in
[Retained email](./email.md#retention-and-operations). Never inspect production
email content with unaudited operator SQL as a substitute for its read API.

## Expired credential removal

`identity.Expiry.RemoveExpired` removes expired sessions and recovery tokens
hourly. The tables have no expiry index. After every tenant's credential
removal, the same run purges sign-ins older than 90 days; see
[Sign-in recording](./sign-ins.md#privacy-and-retention).
