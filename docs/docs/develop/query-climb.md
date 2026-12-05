---
title: SQL performance measurements
description: How to run the frozen queryclimb SQL measurement tooling, how to read its gates and how to run its qualification journeys.
---

# SQL performance measurements

Read this before collecting SQL measurements or judging a candidate with queryclimb.

- Wrap external builds, tests and data loads in `tools/queryclimb/run.sh` so they
  share the host lock with timed batches.
- A failed noise, equivalence, interface or global-work gate cannot authorize a
  performance change.

Run the qualification journeys with `tools/queryclimb/qualify.sh`; its `--help`
lists the arguments.
