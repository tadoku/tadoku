# Tadoku Monorepo

Developer documentation lives in [`docs/docs`](docs/docs) and is published at https://tadoku.github.io/tadoku/.
Agents start at [`AGENTS.md`](AGENTS.md).

Tadoku is a foreign-language immersion tracker and contest platform: learners
log reading and listening, join contests with registration windows and compare
scores on leaderboards.

## Getting started

Install [Bazelisk](https://github.com/bazelbuild/bazelisk); it runs the Bazel
version pinned in `.bazelversion`.

```sh
eval "$(tools/test-services.sh up)"       # disposable services the backend tests need
bazel test //services/...                 # backend build and tests
tools/check                               # the CI checks for your changed paths
cd frontend && pnpm paper-styleguide      # Paper styleguide (no dev overlay)
```

## Dev Environment

dev-cli deploys branch overlays to the Tadoku development namespaces (`tdk-dev-*`)
of the shared homelab production cluster (`homelab-talos-prod`), beside a shared
base that Argo CD keeps running; there is no local cluster.
`.dev/config.yaml` holds the committed configuration: hosts, registry and TTL.
Replace the example owner `alice` with a stable label unique to your checkout.

```sh
dev up --owner alice         # keep it running; flags come before positional args
dev url --owner alice --host next.tadoku.dev.lab '/'  # open the printed Webv3 link and sign in there
dev down --owner alice       # Ctrl-C alone leaves overlays running
```

See
[Development environment](docs/docs/develop/environment.md) and
[Verifying changes](docs/docs/develop/verifying-changes.md). Agents use the
[dev-cli](.agents/skills/dev-cli/SKILL.md) and
[verify-tadoku](.agents/skills/verify-tadoku/SKILL.md) skills for the same work.
