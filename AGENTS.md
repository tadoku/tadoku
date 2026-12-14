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
