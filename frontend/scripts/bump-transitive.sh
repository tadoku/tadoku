#!/usr/bin/env bash
# Usage: frontend/scripts/bump-transitive.sh <package>@<version>
#
# Bumps an indirect dependency of the frontend workspace, which pnpm 10 cannot do from Dependabot's update. Adds
# <package>: <version> to pnpm.overrides in frontend/package.json, runs pnpm install --lockfile-only, removes the
# override again and reruns it, so the lockfile keeps the new resolution without a lasting override. Fails, with
# package.json restored, unless pnpm-lock.yaml then resolves <package>@<version>. Commit pnpm-lock.yaml.
set -euo pipefail

die() {
  echo "bump-transitive: $*" >&2
  exit 1
}
[[ ${1:-} != -h && ${1:-} != --help ]] || { sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' "$0"; exit 0; }
[[ $# == 1 && $1 =~ ^(@?[^@[:space:]]+)@([^@[:space:]]+)$ ]] || die "usage: bump-transitive.sh <package>@<version>; see --help"
name=${BASH_REMATCH[1]} version=${BASH_REMATCH[2]}
cd "$(dirname "$0")/.."

original=$(mktemp)
cp package.json "$original"
trap 'cp "$original" package.json; rm -f "$original"' EXIT
NAME=$name VERSION=$version node -e '
const fs = require("node:fs")
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"))
const overrides = ((pkg.pnpm ??= {}).overrides ??= {})
if (process.env.NAME in overrides) {
  console.error(`bump-transitive: package.json already overrides ${process.env.NAME}; change that override instead`)
  process.exit(1)
}
overrides[process.env.NAME] = process.env.VERSION
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n")
'
pnpm install --lockfile-only
cp "$original" package.json
pnpm install --lockfile-only
grep -qE "^  '?$(sed 's/[][\.*^$/]/\\&/g' <<<"$name@$version")'?:" pnpm-lock.yaml ||
  die "pnpm-lock.yaml does not resolve $name@$version without the override; a direct dependency's range may exclude it"
echo "pnpm-lock.yaml resolves $name@$version; other locked versions:"
grep -E "^  '?$(sed 's/[][\.*^$/]/\\&/g' <<<"$name")@" pnpm-lock.yaml | grep -vF "$name@$version" || echo "  none"
