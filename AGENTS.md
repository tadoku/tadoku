# Agent guide

This is the entry point for work in the Tadoku monorepo. It holds the rules for
every change and names the page that holds each area's rules. Before you change
files in an area, read its page; those rules are as binding as this file.

## Repository map

| Path | Contains |
| --- | --- |
| `services/tadoku-api/` | Tadoku API, the only backend (Go, built with Bazel) |
| `services/tadoku-email/` | Email renderer (TypeScript, built with Bazel) |
| `services/` | Supporting services and shared packages in `services/common/` |
| `frontend/` | pnpm workspace: webv2, the Paper apps (Webv3 serves the admin at `/admin`) and the `ui`, `paper-ui` and generated `api-client` packages |
| `docs/docs/` | Developer documentation, published at https://tadoku.github.io/tadoku/ |
| `.dev/`, `k8s/dev/base/` | Development environment: dev-cli configuration and the Argo CD base |
| `scripts/`, `tools/` | Code generation, development seeding and CI checks |
| `.agents/skills/` | Repository `dev-cli` and `verify-tadoku` skills |

## Rules for every change

- **Prefer deep modules over shallow modules.** Give callers a small, coherent
  interface that hides meaningful complexity. Keep a responsibility's rules
  and sequencing with its owner instead of making callers assemble them from
  pass-through helpers. Judge depth by what callers must know, not file or
  function length. Preserve real authorization, transaction and provider
  boundaries; see [Module design](docs/docs/architecture/module-design.md).
- **Make impossible states impossible to represent.** Model data so only valid
  combinations can be constructed: distinct types for different operations and
  explicit variants with required payloads for mutually exclusive states, not
  independent flags and optional fields. Parse and validate external input at
  the boundary, then pass domain values through the application.
- **CMS-managed page content is edited in the admin CMS only.** Public pages such
  as Contact and About store their HTML in the CMS. When a request is page copy
  rather than application code, stop immediately: do not open a pull request,
  hardcode the copy, write a migration or SQL rewrite, or invent a workaround.
  Report that the edit belongs in the admin CMS.
- **Use `pnpm`, never `npm`. Use `bazel`, never `go`.**
- **Lay out Go for readers, not just `gofmt`.** Group function bodies into
  cohesive blocks separated by blank lines, wrap lines past about 120 columns
  one parameter, argument or clause per line, and put table entries and SQL
  rows one per line. Follow [Go style](docs/docs/tadoku-api/go-style.md) for
  all new and changed Go, including tests.
- **Go comments give usage instructions, not code narration.** Keep `//go:`
  directives. Add prose only at a declaration when callers need a non-obvious
  constraint; test fixture safety comments begin `// Test safety:`. Do not use
  comments to suppress lint, justify a defect or restate code. Summaries of
  return values, ownership and constructor defaults are restatements when the
  code already shows them. Run
  `bazel run //tools/ci/commentpolicy` after changing Go comments.
- **Ship every database migration as a standalone change.** Put it in its own
  commit and pull request, separate from runtime code, and deploy it
  independently while it remains compatible with the currently deployed
  application. Dependent runtime pull requests may be opened in a review stack
  before the migration is deployed. Before merging or deploying dependent work,
  the migration must be merged and deployed, and the dependent stack must be
  rebased onto the updated `main`. Never combine a migration and runtime
  behavior in one commit, pull request or deployment, including within a
  stacked series.
- **Commit atomic diffs.** Split larger refactors into coherent chunks, such as
  one commit per page, service or domain area.
- **Keep plans, work-in-progress notes and verification evidence out of the
  repository.** Attach evidence to the pull request.
- **Show every UI change in its pull request.** Capture the changed states,
  before and after, and upload them into the description with
  `gh pr edit <number> --attach`, as
  [Publishing PR evidence](.agents/skills/verify-tadoku/references/pr-evidence.md)
  describes. GitHub CLI supports uploads, so "could not upload" is not an
  outcome: if an upload fails, report its exact error. When a change has no
  visible effect, say so in the description instead.
- **Never commit credentials, private keys or kubeconfigs.**
- **Fix bugs from a reproduction.** Reproduce first with the smallest useful
  test, build, lint check or manual scenario. Add a regression test when it
  protects meaningful behavior, and confirm it fails for the intended reason
  before the fix. Have subagents implement the fix and prove it against the
  reproduction and affected checks.
- **Keep the docs current.** Update the page that documents a behavior,
  convention or workflow in the same pull request that changes it. Durable docs
  describe the current state only, without task history or issue numbers. They
  state rules and point to the code; they do not list current instances
  (existing concerns, features, call sites) or examples, which go stale.

## Before you change … read

| Area | Read first |
| --- | --- |
| A module boundary, public interface or shared abstraction | `docs/docs/architecture/module-design.md` |
| Tadoku API code, the first time | `docs/docs/tadoku-api/index.md` |
| Any handwritten Go, including tests | `docs/docs/tadoku-api/go-style.md` |
| An application operation, feature, repository or domain package | `docs/docs/tadoku-api/conventions.md` |
| The OpenAPI contract in `services/tadoku-api/spec/openapi/` or a request or response shape | `docs/docs/tadoku-api/contract.md` |
| A migration, SQL query or transaction | `docs/docs/tadoku-api/database.md` |
| Background jobs, worker handlers, replay or message-version changes | `docs/docs/tadoku-api/jobs.md` |
| Filing or executing an account deletion | `docs/docs/tadoku-api/account-deletion.md` |
| Any Go test | `docs/docs/tadoku-api/testing.md` |
| A TLA+ model in `services/tadoku-api/spec/tla/`, or code a model describes | `docs/docs/tadoku-api/formal-specs.md` |
| HTTP golden cases, fixture tokens or relationships | `docs/docs/tadoku-api/http-e2e.md` |
| An E2E scenario that owns its tenants | `docs/docs/tadoku-api/scenario-fixtures.md` |
| A user journey | `docs/docs/tadoku-api/user-journeys.md` |
| An import, package, feature or Bazel visibility | `docs/docs/tadoku-api/import-boundaries.md` |
| API startup, environment variables or provider clients | `docs/docs/tadoku-api/configuration.md` |
| The job worker's settings, tenant scope, listeners or metrics | `docs/docs/tadoku-api/worker-configuration.md` |
| A cross-cutting concern, or a feature's entries in one | `docs/docs/architecture/cross-cutting-concerns.md` |
| Access rules, roles or bans | `docs/docs/architecture/authorization.md` |
| A permission namespace, handle or relationship, or a check | `docs/docs/architecture/permission-model.md` |
| Feature flags | `docs/docs/architecture/feature-flags.md` |
| A call from one service to another, or an Oathkeeper token exchange | `docs/docs/architecture/service-tokens.md` |
| webv2 or the `ui` package | `docs/docs/frontend/conventions.md` |
| Styles or design tokens in `paper-ui` or a Paper application | `docs/docs/frontend/paper-styling.md` |
| A frontend call to Tadoku API or `frontend/packages/api-client` | `docs/docs/frontend/api-client.md` |
| A Paper application or `paper-ui` | `docs/docs/frontend/paper-composition.md` |
| A TypeScript service, or the root `package.json` or pnpm workspace | `docs/docs/develop/toolchain.md`, section "TypeScript services" |
| Build tooling, code generation or CI | `docs/docs/develop/toolchain.md`, and `docs/docs/develop/ci-workflows.md` for CI |
| Running your branch on the development cluster | `docs/docs/develop/environment.md` |
| Deploying a branch to production | `docs/docs/develop/production-branches.md` |
| Using dev-cli for live branch edits | `.agents/skills/dev-cli/SKILL.md` |
| Proving a change works | `.agents/skills/verify-tadoku/SKILL.md`, then its feature map |
| Opening a pull request that changes UI | `.agents/skills/verify-tadoku/references/pr-evidence.md` |
| `k8s/dev/base/` or the development base | `docs/docs/operations/development-base.md` |
| A docs page | `docs/docs/index.md` |

## Checks before a pull request

- Every change: `./tools/ci/check_file_sizes.sh`. A handwritten file over
  20,000 bytes fails; split it as its error message describes.
- Backend: `gofmt -w services/`, `bazel run //:gazelle`,
  `bazel run //tools/ci/commentpolicy`, then
  `bazel build //services/... && bazel test //services/...`.
- TypeScript service: `pnpm install` at the root when a `package.json`
  changed, then `bazel test //services/<name>/...`.
- Frontend, from `frontend/`: `pnpm --filter <app> exec tsc --noEmit`,
  `pnpm --filter <app> lint`, then `pnpm build`.
- Docs, from `docs/`: `pnpm build` and `pnpm docs:check`.

`docs/docs/develop/verifying-changes.md` lists the checks for each kind of
change, including code generation.

## Enforced rules

When a correction repeats, enforce its rule with a check and add it here.

| Rule | Enforced by |
| --- | --- |
| Handwritten files stay under 20,000 bytes | `.github/workflows/verify-file-sizes.yaml` runs `tools/ci/check_file_sizes.sh` |
| Migrations ship in a standalone pull request | `.github/workflows/verify-standalone-migrations.yaml` |
| Go comments follow the comment policy | `.github/workflows/build-bazel.yaml` runs `//tools/ci/setup:policies_test` |

## How the docs are organized

- Folders in `docs/docs/` match the site sidebar: `develop/`, `architecture/`,
  `tadoku-api/`, `frontend/`, `operations/` and the generated `api/` reference.
- Every page's frontmatter `description` says what it covers, and its first line
  says when to read it. Check those before reading a page in full.
- Repository paths in pages are inline code relative to the repository root.
- `pnpm docs:check` fails when a page lacks a description, an inline repository
  path does not exist, or a relative link in `AGENTS.md`, a README or a skill is
  broken.
