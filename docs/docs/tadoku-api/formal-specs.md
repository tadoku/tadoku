---
title: TLA+ models
description: How Tadoku API state machines are modelled in TLA+ and checked by TLC as Bazel tests, how to run and read the checks, and how models are kept in step with the code they describe.
sidebar_position: 5.5
---

# TLA+ models

Read this when you change a TLA+ model, or change code that a model describes.

A model is a small, hand-written TLA+ description of a concurrent design; TLC
explores every reachable state within small bounds. Models catch interleaving
bugs, not Go or SQL bugs, and nothing checks automatically that the code still
matches a model.

## Before changing code

Search `services/tadoku-api/spec/tla/` for the path of the file you are
changing. A model's header must name every source file it describes. When a
model's header names yours, update the model in the same pull request and run
its check. CI reruns a model only when its own files change, so
it never notices code drift.

## Run the checks

```sh
bazel test //services/tadoku-api/spec/tla/...              # every CI model
bazel test //services/tadoku-api/spec/tla:<model>_test     # one model
```

Targets tagged `manual` are not part of `//...`; run them by name. Add targets
with the `tlc_test` macro in `services/tadoku-api/spec/tla/tlc.bzl`.

## Write a model

- Write plain TLA+, not PlusCal.
- Start the module with a comment naming every source file it describes.
- Give each SQL query or Go transition one action with the same name.
- Model one SQL statement that locks its rows as one action. Split a
  transaction that takes several locks into one action per step, tracked by a
  program counter, so other transactions can run between the steps. Split a
  statement that reads before it writes without taking a lock, such as an
  `insert … select`, into a read action and a write action.
- Leave clocks out. Let a lease or deadline lapse through its own action, so
  TLC tries it at every point.
- Keep CI bounds small, such as two workers and two jobs, so each model checks
  in seconds. Put larger bounds in a `manual` configuration
  (`<Name>_<purpose>.cfg`).
- Check a model against a deliberate bug before trusting it: change an action
  the way a plausible code bug would, confirm TLC fails on the expected
  property, then revert.

When the code breaks a property, put that property in a `manual`
configuration. Its counterexample is the reproduction for the fix, and the
fixing pull request moves the property into the CI configuration. A property
the code breaks by design also gets a `manual` configuration, with a target
comment saying it is accepted.

## Read a counterexample

The test log shows TLC's error and the shortest trace to the violation; each
state names the action that produced it. Decide whether the code, the model or
the property is wrong.
