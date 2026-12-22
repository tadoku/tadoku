---
title: Contributing workflow
description: The change rules.
sidebar_position: 4
---

# Contributing workflow

Read this when you are about to commit, open a pull request or pick up a bug report.

[Verifying changes](./verifying-changes.md)
covers proving a change works.

- Never commit credentials: private keys, kubeconfigs, tokens or plaintext
  Secrets. `tools/ci/check_pr_diff.sh` catches only private keys, kubeconfig
  client keys, fixture credentials (`TADOKU_DEV_{ADMIN,READER}_{EMAIL,PASSWORD}`)
  set to a literal, and literal tokens, passwords, secrets or keys in a bazelrc.
  Its header lists the other changes it rejects.
- Fix a bug from a reproduction, with a regression test that fails for the
  intended reason before the fix.
- Design for callers: small interfaces that hide real complexity, and types
  that make invalid states unrepresentable. See
  [Module design](../architecture/module-design.md).
- Push changes to `.github/workflows/` over SSH: the agents' `gh` token has no
  `workflow` permission. GitHub also shows that token `BLOCKED` for a pull
  request with green checks when merging it would create a version of a workflow
  file that no branch has yet; merge `main` into the pull request's branch and
  push it over SSH to clear that.
