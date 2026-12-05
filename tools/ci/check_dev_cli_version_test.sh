#!/usr/bin/env bash
# Runs tools/ci/check_dev_cli_version.sh against throwaway repositories.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/check_dev_cli_version.sh"
failures=0

expect() {
  local want=$1 name=$2 setup=$3
  local repo got=pass
  repo=$(mktemp -d)
  git -C "$repo" init -q
  mkdir -p "$repo/.dev"
  echo v0.13.0 >"$repo/.dev/dev-cli-version"
  (cd "$repo" && eval "$setup" && git add -A)
  (cd "$repo" && "$script" >/dev/null 2>&1) || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: $name: got $got, want $want"
    failures=$((failures + 1))
  fi
  rm -rf "$repo"
}

expect pass "version only in its file" 'echo "go install github.com/antonve/dev-cli/cmd/dev@\$(cat .dev/dev-cli-version)" >install.sh'
expect pass "a variable version" 'echo "go install \"github.com/antonve/dev-cli/cmd/dev@\$DEV_CLI_VERSION\"" >w.yaml'
expect fail "a pinned install" 'echo "go install github.com/antonve/dev-cli/cmd/dev@v0.12.0" >README.md'
expect fail "a pinned workflow variable" 'echo "      DEV_CLI_VERSION: v0.13.0" >w.yaml'
expect fail "a minimum version in prose" 'echo "Check \`dev version\` (v0.13.0 or newer)." >SKILL.md'
expect fail "a version in dev-cli prose" 'echo "Install dev-cli v0.13.0 first." >README.md'
expect fail "a version a command must print" 'printf "dev version  # must print v0.13.0\n" >README.md'
expect pass "an exempt pr-branch example" 'mkdir -p .github/workflows && echo "Set DEV_CLI_VERSION to a dev-cli release tag, such as v0.11.1." >.github/workflows/pr-branch-reconcile.yaml'
expect pass "another tool's version" 'echo "Install kubectl v1.31.0." >README.md'
expect fail "a missing version file" 'rm .dev/dev-cli-version'

[[ $failures -eq 0 ]] && echo "check_dev_cli_version: all cases pass"
exit "$failures"
