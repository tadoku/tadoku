#!/usr/bin/env bash
# Usage: scripts/dev/install-dev-cli.sh
#
# Installs dev-cli at the release in .dev/dev-cli-version into GOBIN, or $(go env GOPATH)/bin. If Git's HTTPS
# credentials fail, it retries once with an SSH insteadOf rewrite for this command only. It then checks that the
# dev on PATH is the one it installed, so an older installation never shadows it.
#
# It refuses while your own dev up loops run and lists them: stop those first. It never looks at or stops other
# users' processes; leave their loops alone.
set -euo pipefail

if [[ ${1:-} == -h || ${1:-} == --help ]]; then
  sed -n '2,/^set /p' "$0" | sed '$d; s/^# \{0,1\}//'
  exit 0
fi
loops="$(pgrep -a -u "$(id -u)" -f '(^|/)dev up( |$)' || true)"
if [[ -n $loops ]]; then
  printf 'Stop your running dev up loops before upgrading dev-cli:\n%s\n' "$loops" >&2
  exit 1
fi
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
module="github.com/antonve/dev-cli/cmd/dev@$(tr -d '[:space:]' <"$root/.dev/dev-cli-version")"
export GOPRIVATE=github.com/antonve/dev-cli
go install "$module" ||
  GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=url.git@github.com:.insteadOf GIT_CONFIG_VALUE_0=https://github.com/ \
    go install "$module"

bin="$(go env GOBIN)"
bin="${bin:-$(go env GOPATH)/bin}"
if [[ "$(command -v dev || true)" != "$bin/dev" ]]; then
  echo "dev on PATH is '$(command -v dev || echo missing)', not $bin/dev; put $bin first on PATH." >&2
  exit 1
fi
dev version
