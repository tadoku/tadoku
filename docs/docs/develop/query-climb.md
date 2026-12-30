---
title: SQL performance measurements
description: How to run the frozen queryclimb SQL measurement tooling, how to read its gates and how to run its qualification journeys.
---

# SQL performance measurements

Read this before collecting SQL measurements or judging a candidate with queryclimb.

queryclimb only connects to its own PostgreSQL on `127.0.0.1:55436`. Start it
once per host; `docker ps` shows whether another checkout already did:

```sh
docker run -d --name tadoku-query-climb -p 127.0.0.1:55436:5432 \
  -e POSTGRES_PASSWORD=queryclimb \
  postgres:18.7@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328 \
  -c shared_preload_libraries=pg_stat_statements -c pg_stat_statements.track=top \
  -c compute_query_id=on -c track_io_timing=on
```

A plain server computes no query identifiers, so measurements fail with
`EXPLAIN did not return a query identifier`, and timed batches read
`pg_stat_statements`, which only works preloaded. The journeys
find the server by the container name `tadoku-query-climb`. A new server then
needs `queryclimb init` and `queryclimb seed`, as
[Performance](performance.md) describes.

## Interrupted measurements

Before making copies, `baseline` and `attempt` acquire the host lock and
recover temporary copies from interrupted runs. Each temporary copy has its
own PostgreSQL role without login. The migration user inherits that role.
Before table setup, Queryclimb records the database name, database OID and
owner OID in `public.queryclimb_clones` in the local `postgres` database.

Cleanup checks all three values and drops the database as its individual
owner. PostgreSQL checks ownership again under lock if another session
replaces the database during cleanup. Busy copies wait for the next run.
Cleanup never disconnects clients.

Explicit `clone` commands, including those used by journeys, never register
copies. Supplying a tracked copy as an input removes it from tracking. Older
copies and copies left before their database OID was recorded stay untouched.
Renamed and adopted copies keep their owner roles.

To test interruptions, use a frozen binary and a new evidence directory.
The test starts its own disposable PostgreSQL container and needs port 55436
free. Leave an existing server running and use a different host if necessary.

```sh
python3 tools/queryclimb/cleanup_journey.py "$binary" "$evidence"
```

## Running measurements

- Run each checkout's own `tools/queryclimb/run.sh`. It works on the checkout it
  lives in, so another checkout's copy builds and regenerates files there.
- Wrap external builds, tests and data loads in `tools/queryclimb/run.sh` so they
  share the host lock with timed batches.
- On a Fleet machine, take a Fleet lease before the host lock, never while
  holding it: a whole-machine claim that needs the lock would wait for the
  holder, which waits for the claim. `tools/queryclimb/run.sh` leases two slots
  first. Do not wrap Bazel in a frozen binary's `exec`, which takes only the
  lock.
- Size each case to a target batch duration with `--batch-ms` (default `50` ms)
  and `--batches` (default `35`, minimum `15`) instead of passing one global
  `--iterations` across mixed-latency cases.
- A read candidate gets its own execution count, so one far faster than the
  baseline is not timed over a batch too short to measure. The count stops
  growing below 0.03 ms per execution, where batches fall short of `--batch-ms`.
  A/A runs and writes use one count for both sides.
- Before each batch the collector runs the query untimed until it reads nothing
  from outside `shared_buffers`, reads about the same three times in a row, or
  has run five times. The three clones evict each other's pages there, so a batch
  would otherwise time how long ago its clone last ran. This at least doubles the
  time to collect a query slower than `--batch-ms`; one that never fits takes
  four to five times as long, at most six.
- Latencies leave out the reads of a cold cache, so also compare the target's
  `shared_buffers` in the baseline and candidate metrics. Do not compare latencies
  with samples from a binary that did not run the query untimed first, and collect
  the A/A calibration and the candidate run with the same binary.
- The gate recomputes every noise number from raw samples: the 31 initial probe
  pairs, the alternating baseline and candidate batches, and one in-run probe per
  batch (`in_run_probe_ms`). Recollect evidence that lacks raw in-run probes or
  whose initial probe has fewer than 6 pairs, the fewest that reach 95% coverage.
- Health is three per-batch spreads, each a robust standard deviation of log
  ratios taken from their interquartile range: the initial probe pairs, the
  baseline/candidate pairs, and each in-run probe against its own pair's
  geometric mean, so drift shared by all clones cancels. A spread over 15% stops
  collection and fails the gate. The ceiling is per batch, so it means the same
  at any `--batches`.
- The A/A calibration sets the margins. A case's margin is the larger end of
  the 95% sign-test interval of its A/A paired ratio, at least 2%. The target's
  margin is the larger end of the pooled A/A interval (pooling as below), also
  at least 2%. A calibration case that is unhealthy or whose margin exceeds 15%
  fails, and the collector stops an A/A run with such a case.
- A candidate passes when the target's pooled 95% upper bound is below
  `1 − margin` and the geometric mean of its cases' total-time ratios is below
  1. The pooled interval is centered on the geometric mean of the cases' paired
  medians; its distances below and above add each case's own distances in
  quadrature, so one case pools to exactly its own interval and one strongly
  improved case can carry unchanged ones.
- A case fails when the lower end of its interval exceeds `1 + its margin`, or
  when its total-time ratio exceeds both 1 and the upper end of its interval by
  more than its margin. That second check catches a candidate whose slow
  minority of batches costs more time than the rest save. Total time leaves out
  two distinct pairs, the one that most favors each side, so a single transient
  spike does not decide it.
- More batches narrow the interval: on a noisy host, rerun with `--batches 70`
  instead of retrying at the default.
- A failed noise, equivalence, interface or global-work gate cannot authorize a
  performance change.
- Keep unshipped candidate patches in a durable location (such as a non-merged
  branch or a Draft note alongside the scratch evidence), because host scratch
  directories expire.

Run the qualification journeys with `tools/queryclimb/qualify.sh`; its `--help`
lists the arguments. `aa_live` times two real A/A runs of the `--cases` file on
the template, so run it on a quiet host.
