---
title: Contributing workflow
description: Where the contribution policy and change rules live, the PR-body notes reviewers expect, the migration-move label and CMS-managed content.
sidebar_position: 4
---

# Contributing workflow

Read this when you are about to commit, open a pull request or pick up a bug report.

`CONTRIBUTING.md` at the repository root states who may contribute and how to
report bugs and security issues. Run `tools/check` before a pull request; it
runs the CI checks for the paths you changed. [Verifying changes](./verifying-changes.md)
covers proving a change works.

- Commit atomic diffs, one coherent area per commit.
- Never commit credentials: private keys, kubeconfigs, tokens or plaintext
  Secrets. `check_pr_diff.sh` catches only private keys and kubeconfig client
  keys.
- Fix a bug from a reproduction, with a regression test that fails for the
  intended reason before the fix.
- Update the page that documents a behavior in the same pull request that
  changes it.
- Design for callers: small interfaces that hide real complexity, and types
  that make invalid states unrepresentable. See
  [Module design](../architecture/module-design.md).

Explain reviewed HTTP golden changes and any intentional import-boundary change
in the pull request body.

## Migrations ship alone

`verify-standalone-migrations.yaml` rejects a pull request that mixes migration
files with other changes or edits an applied migration. A pull request that only
moves existing migrations may set the `migration-move` label to bypass both
checks. Merge and deploy a migration before the runtime changes that depend on
it, then rebase those onto `main`. See [Tadoku API database](../tadoku-api/database.md).

## CMS-managed content

Public page copy, such as the Contact and About pages, is edited in the admin
CMS only, never as a frontend change, migration or SQL rewrite.
