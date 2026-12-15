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
To answer a question about production data, query the homelab's live read-only copy as its [runbook](https://github.com/antonve/homelab/blob/main/docs/runbooks/tadoku-replica.md) describes, never production itself. Its rows are unmasked personal data: never paste them into code, pull requests or chat.
