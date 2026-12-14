---
title: SQL performance measurements
description: How to run the frozen queryclimb SQL measurement tooling, how to read its gates and how to run its qualification journeys.
---

# SQL performance measurements

Read this before collecting SQL measurements or judging a candidate with queryclimb.

- Wrap external builds, tests and data loads in `tools/queryclimb/run.sh` so they
  share the host lock with timed batches.
- Size each case to a target batch duration with `--batch-ms` (default `50` ms)
  and `--batches` (default `35`, minimum `15`) instead of passing one global
  `--iterations` across mixed-latency cases.
- Noise is recomputed from raw paired samples (exact 95% sign-test CI on the
  initial probe and paired batches, plus the median deviation of the in-run probe
  batches from their own median); the 10% ceiling and `2×` noise acceptance
  threshold still apply unchanged. The initial probe needs at least 6 pairs, the
  fewest that reach 95% coverage, so recollect evidence with shorter probes.
- A failed noise, equivalence, interface or global-work gate cannot authorize a
  performance change.
- Keep unshipped candidate patches in a durable location (such as a non-merged
  branch or a Draft note alongside the scratch evidence), because host scratch
  directories expire.

Run the qualification journeys with `tools/queryclimb/qualify.sh`; its `--help`
lists the arguments.
