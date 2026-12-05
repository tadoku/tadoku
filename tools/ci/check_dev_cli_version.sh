#!/usr/bin/env bash
# Usage: tools/ci/check_dev_cli_version.sh
# .dev/dev-cli-version is the only place that names a dev-cli version; scripts/dev/install-dev-cli.sh and the
# workflows read it. Fails on any other dev-cli version literal in tracked files.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
version=$(tr -d '[:space:]' <.dev/dev-cli-version 2>/dev/null) || version=
[[ $version =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo ".dev/dev-cli-version must hold one release tag, such as v0.13.0" >&2; exit 1; }
# pr-branch workflows still read the prod-branch variable DEV_CLI_VERSION; their error messages give an example tag.
if git grep -nIE 'dev-cli/cmd/dev@v[0-9]|DEV_CLI_VERSION: *v[0-9]|(dev-cli|dev version)[^/]{0,40}\bv[0-9]+\.[0-9]+' -- \
  ':!.dev/dev-cli-version' ':!tools/ci/check_dev_cli_version*' ':!.github/workflows/pr-branch-*.yaml' >&2; then
  echo "Name the dev-cli version only in .dev/dev-cli-version." >&2
  exit 1
fi
