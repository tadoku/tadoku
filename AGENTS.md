# Agent guide

Tadoku monorepo.

| Path | Contains |
| --- | --- |
| `services/tadoku-api/` | Tadoku API and job worker, the only backend (Go, built with Bazel) |
| `services/tadoku-email/` | Email renderer (TypeScript, built with Bazel) |
| `frontend/` | pnpm workspace of web apps and packages |
| `tools/`, `scripts/` | Checks, code generation and dev helpers |

Use `pnpm`, never `npm`; use `bazel` for Go and service builds and tests, and `pnpm` scripts for the frontend. Before a pull request, run `tools/check`.
Architecture, backend conventions and testing guidelines are in `docs/docs/`; start at `docs/docs/tadoku-api/index.md` or `docs/docs/frontend/conventions.md`.
Test behaviour end to end first: HTTP E2E in `services/tadoku-api/e2e/`, browser specs in `frontend/apps/*/e2e/`. Everything else is a black-box `package <name>_test` test through the exported API, against real PostgreSQL or Valkey where the code touches them. Never write white-box tests, `export_test.go` files or `vi.mock`. Test a `cmd/` binary by running it from `e2e/`, never in `package main`. Enforced by gopolicy's `test-layout` rule and oxlint (`tools/check`); `tools/ci/gopolicy/test-layout-allowlist.txt` only shrinks.
To answer a question about production data, query the homelab's live read-only copy as its [runbook](https://github.com/antonve/homelab/blob/main/docs/runbooks/tadoku-replica.md) describes, never production itself. Its rows are unmasked personal data: never paste them into code, pull requests or chat.
