---
title: Verifying changes
description: How to prove a Tadoku change works in the development environment, how to run the pre-PR checks and where the evidence rules live.
sidebar_position: 3
---

# Verifying changes

Read this when you need to show that a change works before asking for review.

Proof is the user action, the visible result, any persisted or downstream
effect, and the empty, failure or permission state the change could break.
The feature map in `.agents/skills/verify-tadoku/references/features/README.md`
lists the journeys for each area; agents follow the verify-tadoku skill.

## Run it in the development environment

Start a dev-cli branch overlay as described in
[Development environment](./environment.md) and use its printed `dev url`
links.

- Before a write, run `scripts/dev/probe-route` against your branch API host;
  its `--help` says when to add `--api-overlay`.
- Accounts belong to your branch tenant. Use its fixture accounts or
  disposable accounts you own without changing canonical credentials or roles.
  Change only your tenant's roles and Flipt namespace.

Changes to dev-cli routing or synchronization must also pass the gates in
`.dev/acceptance.md`.

## Checks before a pull request

Run `tools/check` before every pull request; `tools/check --help` lists its
options and the environment variables that mirror override labels. It runs the
CI checks for the paths you changed, including Gazelle and the code generators,
and fails while their output differs from your checkout. When every check
passes, it reviews the change against `tools/review/rules.md` with a local
model and prints a `Review-Stamp:` line. Without the `codex` or `claude` CLI,
or with a base other than the merge-base with `origin/main`, it warns and
prints none. Paste the stamp into the pull request body and push exactly the
tree it names.

With `PR_TITLE` and `PR_BODY` set, `tools/check` also validates the title and
body. To run just that check, use `tools/ci/check_pr_body.py --local`. It
compares the working tree with the merge base of `HEAD` and `origin/main`
and ignores the stamp, even if it is stale. In CI,
`verify-pr-body.yaml` rejects a missing stamp or one that no longer matches
the rules or the head's tree.

If you only delete frontend runtime files, list the tested commit and each
check's result under `## Verification`. No attachments are required. If you
add or edit a runtime file in an app or `paper-ui`, include at least two
GitHub attachments showing the before and after states. The checker makes one
exception. In an existing `.ts` file under
`frontend/packages/paper-ui/src/tokens/`, a change only to comments that stand
on their own lines before a top-level statement is not a runtime change, so it
needs no `## Verification` section and no attachments. Everything else still
counts: a comment inside a declaration, after code on the same line or at the
end of the file, a comment that starts with `///` or has `@`, `#` or `!` after
whitespace, `*` or `/` (such as `@ts-nocheck`, `@deprecated` or `#fff`), text
inside a template literal, and any other runtime file in the pull request.

When a TypeScript service's `package.json` changes, run `pnpm install` at the
repository root and commit `pnpm-lock.yaml`.

For tenant image, overlay or lifecycle changes, `verify-dev-base.yaml` runs the
disposable base proof and `verify-repo-hygiene.yaml` validates the rendered
base. Complete the applicable live gates in `.dev/acceptance.md`.
