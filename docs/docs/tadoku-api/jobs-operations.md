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
the worker, and a lost cache key is only a miss.
`services/tadoku-api/spec/tla/LeaderboardCache.tla` models the read path.
`TestLeaderboardVersionsCoverEveryLeaderboardInput` in
`services/tadoku-api/features/leaderboard/` fails when a relation in
`services/tadoku-api/sql/leaderboard/leaderboard.sql` lacks its triggers; add
the triggers with the query change. Production's Valkey is Upstash, configured
outside this repository, with eviction off.

Leftover leaderboard invalidation jobs complete without doing anything; a
pending or failed one leaves no board stale and needs no replay.

The worker's `/readyz` does not check Valkey or mean that every job succeeded.
Watch the [worker metrics](./worker-configuration.md#worker-metrics): pending
jobs and oldest due age show delayed work, failed jobs show terminal failures,
and unsupported-job gauges show work this worker cannot claim. The backlog
gauges refresh every fifteen seconds.

## Run jobs on your development branch

dev-cli runs your branch's worker beside its API on the shared development
cluster; see [Development environment](../develop/environment.md) for setup.

A `tadoku-worker` override keeps the base worker away from your branch tenant
while your worker runs; a frontend-only branch has no worker, and the base
worker processes its jobs. A branch worker's backlog gauges count only its
tenant.

To check the worker's readiness and metrics, forward its private ports:

```sh
pod=$(kubectl --context homelab-talos-dev -n tdk-dev-tadoku-api get pod \
  -l dev-cli.io/owner=alice,dev-cli.io/service=tadoku-worker -o name)
kubectl --context homelab-talos-dev -n tdk-dev-tadoku-api port-forward "$pod" 8000:8000 9090:9090
curl -s -o /dev/null -w '%{http_code}\n' localhost:8000/readyz
curl -s localhost:9090/metrics | grep '^tadoku_worker_'
```

To inspect rows, connect psql to database `tadoku` (`tadoku-<route>` on a
migration branch) as the non-owner runtime role, using the credentials in
Secret `tadoku.tadoku-dev-db.credentials.postgresql.acid.zalan.do` in
`tdk-dev-tadoku-api` and a port forward to the primary pod selected by
`cluster-name=tadoku-dev-db,spilo-role=master` in `tdk-dev-data`. Run the
[inspection queries](#inspect-and-replay-retained-work) with your own tenant.

To replay a failed job in your tenant, run the
[replay command](#inspect-and-replay-retained-work) in your branch's worker pod
with `--tenant tadoku/<route>`; that pod already connects to the database your
branch uses. A frontend-only branch has no worker; run it in the base worker
pod instead.

## Successful-job retention

The worker deletes completed jobs after 90 days
(`jobqueue.Service.CleanupCompleted`). Completed replays stay indefinitely,
like the failed jobs they replay, because a completed replay is what refuses
further replays in its lineage. Pending, running and failed records are never
deleted automatically.

Record important completion evidence before successful history expires. A
missing completed row is not proof that an effect never ran.

## Inspect and replay retained work

`jobs` has row-level security. Connect as the runtime role and set the scope
inside the transaction; without it, the queries return no rows. Set
`tadoku.tenant` to inspect one tenant:

```sql
begin;
select set_config('tadoku.tenant', 'tadoku/prod', true);

select task_type, state, count(*)
from jobs
group by task_type, state
order by task_type, state;

select id, state, attempts, next_attempt_at, lease_expires_at,
       failed_at, last_error, replay_of_id
from jobs
where task_type = 'leaderboard.invalidate_contest.v1'
  and state <> 'completed'
order by id;
rollback;
```

A version retirement must count every tenant. The jobs policy admits the
all-tenants scope:

```sql
begin;
select set_config('tadoku.all_tenants', 'on', true);

select tenant, task_type, state, count(*)
from jobs
where task_type like 'leaderboard.invalidate_contest.%'
group by tenant, task_type, state
order by tenant, task_type, state;
rollback;
```

After repairing the cause, replay a failed job with the worker binary's `replay`
subcommand, inside the worker container and as the runtime role so row-level
security applies:

```sh
tadoku-worker replay --tenant tadoku/prod --id 123 --actor operator-name --reason 'cause repaired'
```

- Replaying a failed `email.send.v1` job can deliver a message the provider
  already accepted, and completes without sending in a tenant that holds its
  mail. Check the email's status as well as the job's; see
  [Retained email](./email.md#delivery-and-failures).
- Verify the new job reaches `completed`. An invalid payload remains invalid on
  replay; repair requires its own reviewed procedure, not repeated replay or a
  name change.

## Retained email maintenance

Email retention periods are in
[Retained email](./email.md#retention-and-operations). Never inspect production
email content with unaudited operator SQL as a substitute for its read API.

## Expired credential removal

`identity.Expiry.RemoveExpired` removes expired sessions and recovery tokens
hourly. The tables have no expiry index; add one only when measured query plans
show the need.
