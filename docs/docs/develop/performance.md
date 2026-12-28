---
title: Performance measurements
description: How to run the tools/perf suites, what their verdicts mean, where budgets live and what each suite needs.
---

# Performance measurements

Read this before you measure Tadoku's performance, change a budget or add a
perf measure.

`tools/perf/run.sh <suite>... --out <dir>` runs one or more suites and writes
`perf-result.json` and `report.html` to the output directory, which must be new
or empty and outside the checkouts. `tools/perf/perf.mjs` documents the
options. The exit status is 0 only when every suite ran and every measure
passes.

## Verdicts

Every measure is `pass`, `regress` or `inconclusive`. An inconclusive measure is
never reported as green. `tools/perf/verdict.mjs` holds the only rule; suites
pass it raw samples and never judge a measure themselves.

- **Timed** measures are paired, alternating baseline and candidate samples,
  judged with the paired interval of
  [SQL performance measurements](query-climb.md). Noise is the larger end of the
  A/A run's 95% paired interval, and the margin is the noise, at least the floor
  and 2%. A measure regresses when the A/B interval lies wholly above
  `1 + margin`, or when its total time, without the pair that most favors each
  side, exceeds both the baseline's and the interval's top by more than the
  margin. It is inconclusive when noise exceeds 10%, when any series' per-batch
  spread exceeds 15%, or when the run did not finish. The series are the A/A and
  A/B pairs, each probe the collector took before a run, and, where samples
  carry an in-run probe, that probe against its own pair. Missing or invalid
  samples are inconclusive.
- **Exact** measures, such as bytes, are compared with the baseline's value and
  an absolute budget.
- **Field** measures read a trailing window of production telemetry and are
  compared with an absolute budget. A window without enough requests is
  inconclusive.

Without `--baseline <checkout of main>`, timed suites run A/A only: the
checkout is measured against itself.

## Budgets

`tools/perf/budgets.json` holds every budget and floor except Webv3's page
budget, which blocks a release and lives in
`frontend/scripts/smoke-webv3-budget.mjs` (see
[Webv3 container](../frontend/webv3-container.md)). Change a budget only in a
reviewed pull request that states the measured value it is based on. Budgets
start at a measured baseline plus a margin: ×1.5 for field latency, because the
API's histogram buckets are coarse; ×1.25 for memory; and, for bundle bytes,
5% or 10 KiB, whichever is larger.

## Suites

| Suite | Measures | Needs |
| --- | --- | --- |
| `field` | API latency per route class (A1), peak memory (E1), job wait (G1) | The homelab Prometheus; `--prometheus` or `PERF_PROMETHEUS_URL` when not in the cluster |
| `sql` | Query latency per case (B1) through queryclimb | queryclimb's loopback PostgreSQL and its `qc_t1` or `qc_t10` template |
| `web` | Compressed JavaScript and CSS each route loads (D1) | `pnpm build` of each app `budgets.json` names, in this checkout and in the `--baseline` checkout |
| `api` | Latency per endpoint class (A2), CPU and allocations per request (E3) | The perf lab |
| `board` | Leaderboard read paths, rebuild cost and board memory (C1 to C4) | The perf lab |
| `capacity` | Sustained request rate of one API (A3), concurrent log creates and lock wait (B5) | The perf lab |

- `field` reads production telemetry only and sends nothing to production. It
  sorts routes into five classes: identity, export, write, signed-in read and
  anonymous read. A signed-in read is a `GET` the API contract marks with a
  session cookie, read from the generated client in
  `frontend/packages/api-client/`. Test tenants are excluded.
- `sql` follows [SQL performance measurements](query-climb.md). Its cases are
  `tools/perf/sql/cases-<scale>x.json`, and `--sql-scale` picks the dataset.
  Create the template once with `queryclimb init` and `queryclimb seed`, and
  again when main gains a migration: a run refuses a template that doesn't match
  the baseline's migrations. With `--baseline`, this checkout's new migrations
  are applied to its own copy of the template, which is then vacuumed and
  analyzed, before anything is timed. A branch with a new migration needs
  `--baseline`; don't rebuild the shared template from the branch. The
  suite builds queryclimb from the baseline checkout, or this one without
  `--baseline`, and freezes the binary in
  the output directory; a case that stops before its last batch is
  inconclusive. On a machine with `fleet`, `tools/perf/run.sh` first takes an
  exclusive `perf-sql` Fleet claim for any run that includes `sql`, so the
  build and every timed batch run with the machine to themselves.
- `web` sums the gzip size of every script and stylesheet each route preloads,
  from the TanStack Start manifest in the build output.

- `api` runs the baseline and candidate API images side by side and loads
  them in rounds of baseline, candidate, baseline, every endpoint class at
  once at the fixed arrival rates in `budgets.json`. Each class sends its
  routes in a fixed rotation, and a class's value per segment is the geometric
  mean of its routes' medians. A class's pooled p95 is checked against its
  budget. CPU and allocations per request come from each API's process
  counters at segment boundaries.
- `board` reads each leaderboard view on four paths (cache hit, rebuild,
  filtered and PostgreSQL only) with the production Valkey round trip injected
  by toxiproxy. It checks that the API's outcome counter names the path it took
  and reads board sizes, memory and rebuild time from Valkey itself.
- `capacity` ramps the `api` mix on one API until a class leaves its p95 budget
  or errors pass the limit, and runs concurrent contest-log writers while it
  samples sessions waiting on the leaderboard versions' advisory lock.

## Perf lab

The `api`, `board` and `capacity` suites run in the perf lab: namespace
`tdk-perf` on the homelab cluster, pinned to the worker labelled
`homelab.io/perf-lab=true`. That worker is shared with other workloads.
`tools/perf/lab/lab.mjs` owns a run:

- A run takes the Lease `tdk-perf/perf-lab`, so one run goes at a time. A Lease
  past its duration can be taken over.
- It deletes what an earlier run left in the namespace and names it in the
  report, refusing a namespace without `resourcequota/perf-lab`.
- It then opens the worker's quiet window, following the perf-window procedure
  in the homelab repository's GitHub runner runbook. It labels the worker
  `homelab.io/perf-quiet=true`, which keeps new CI runners, media and
  maintenance jobs and development pods off it, and waits for the busy ones to
  leave. Idle runners of a warm pool and other pods already there stay.
  `PERF_QUIET_WAIT_SECONDS` bounds the wait, 900 by default; a run that is still
  waiting then, or finds less unrequested CPU on the worker than its quota,
  measures nothing.
  `tools/perf/lab/quiet.mjs` implements the window.
- It creates one Job. The Job's single pod holds PostgreSQL, Valkey, a JWKS
  server and the API containers as native sidecars, at production limits for
  the API, and builds queryclimb's 10x dataset inside the pod.
- A run is discarded if, while it measures, an idle runner takes a job or
  leaves, or a runner, listed workload or development pod that was not on the
  worker when it went quiet binds to it. The driver watches the worker's pods
  from that snapshot on, so a runner that starts and finishes between two
  checks still counts, and it discards the run if the watch cannot resume
  where it stopped.
- On exit, including after a signal, the driver removes the label while it
  still holds an unexpired Lease, then deletes the Job and releases the Lease.
  A driver that dies without that leaves the label; remove it by hand once the
  Lease has expired.
- The Job owns the ConfigMap it reads and the Lease. Once the results are
  copied, or the run fails, is killed or passes its deadline, the driver
  deletes the Job, and garbage collection removes everything it owns. If the
  driver itself dies, the Job's time-to-live and the Lease's duration clean up.
- The last step waits for that and fails the suite if the namespace holds
  anything but its quota and the objects Kubernetes keeps in every namespace.
- Each suite's raw results go to its own directory under the output
  directory, named after the suite. A run that does not finish keeps the pod's
  phase, each container's state and exit code, the pod's events and each
  container's last log lines there in `lab-failure.log`.

Each run builds and pushes the API image of each checkout to the registry.
`PERF_KUBE_CONTEXT`, `PERF_NAMESPACE` and `PERF_REGISTRY` override the
cluster context, namespace and registry. Tokens are signed with a key made for
the run; Oathkeeper and the gateway are not in the path.

The verdict rule has its own test: `node --test tools/perf/verdict.test.mjs`.
