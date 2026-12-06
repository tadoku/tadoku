---
title: TLA+ models
description: How Tadoku API state machines are modelled in TLA+ and checked by TLC as Bazel tests, how to run and read the checks, and how models are kept in step with the code they describe.
sidebar_position: 5.5
---

# TLA+ models

## Before changing code

A model's header must name every source file it describes.

## Write a model

- Give each SQL query or Go transition one action with the same name.
- Keep CI bounds small, such as two workers and two jobs, so each model checks
  in seconds. Put larger bounds in a `manual` configuration
  (`<Name>_<purpose>.cfg`).

When the code breaks a property, give its target `violation = "known"` or
`violation = "accepted"`; `tlc.bzl` describes both.

## Read a counterexample

The test log shows TLC's error and the shortest trace to the violation; each
state names the action that produced it. Decide whether the code, the model or
the property is wrong.
