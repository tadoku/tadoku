---
title: SQL performance measurements
description: How to run the frozen queryclimb SQL measurement tooling, how to read its gates and how to run its qualification journeys.
---

# SQL performance measurements

Read this before collecting SQL measurements or judging a candidate with queryclimb.

`tools/queryclimb/` holds the measurement CLI; its source is the reference for
its isolation, fingerprint, calibration and gate rules.

- Keep the queryclimb binary and source revision frozen outside the checkout
  whose SQL it measures. Store cases, templates, results and reports outside Git.
- The baseline is always `origin/main`. Rebuild templates with `init` after
  `main` gains a migration.
- Wrap external builds, tests and data loads in `tools/queryclimb/run.sh` so they
  share the host lock with timed batches.
- A failed noise, equivalence, interface or global-work gate cannot authorize a
  performance change. When a baseline varies against itself, keep its raw
  failures.
- Enable `include_rows` only in the inspection cases that need page evidence.

Run the qualification journeys with the frozen binary and a new external
evidence directory:

```sh
python3 tools/queryclimb/qualification_journey.py <binary> <evidence-dir>
python3 tools/queryclimb/baseline_buffer_journey.py <binary> <evidence-dir>
python3 tools/queryclimb/aa_calibration_journey.py <binary> <evidence-dir>
python3 tools/queryclimb/aa_page_journey.py <binary> <repo-root> <evidence-dir> \
  <source-db> <candidate-db> <single-case-file> <source-oracle-file>
python3 tools/queryclimb/isolation_journey.py <binary> <repo-root> <evidence-dir> <template>
python3 tools/queryclimb/page_journey.py <binary> <repo-root> <evidence-dir> <template> <cases>
python3 tools/queryclimb/migration_journey.py <binary> <repo-root> <evidence-dir> <template>
```
