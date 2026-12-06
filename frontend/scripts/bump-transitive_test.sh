#!/usr/bin/env bash
# Test for frontend/scripts/bump-transitive.sh in a temporary copy of frontend/. pnpm is a stand-in in
# testdata/bump-transitive/bin.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$here/testdata/bump-transitive/bin:$PATH"
tree=$STUB/frontend
mkdir -p "$tree/scripts"
cp "$here/bump-transitive.sh" "$tree/scripts/"
bump() { (cd "$STUB" && "$tree/scripts/bump-transitive.sh" "$@"); }

failures=0
check() {
  local name=$1
  shift
  if ! "$@" >>"${TEST_LOG:-/dev/null}" 2>&1; then
    echo "FAIL: $name"
    failures=$((failures + 1))
  fi
}
says() {
  local out
  if out=$("${@:2}" 2>&1); then return 1; fi
  [[ $out == *"$1"* ]] || { echo "unexpected failure: $out"; return 1; }
}
reset() {
  rm -f "$STUB"/calls "$STUB"/fail "$STUB"/relock-old
  printf '{\n  "name": "frontend",\n  "pnpm": {\n    "overrides": {\n      "react": "18.2.0"\n    }\n  }\n}\n' >"$tree/package.json"
  printf 'packages:\n  postcss@8.4.1:\n  '"'"'@babel/core@7.0.0'"'"':\n' >"$tree/pnpm-lock.yaml"
  cp "$tree/package.json" "$STUB/package.orig"
  cp "$tree/pnpm-lock.yaml" "$STUB/old-lock.yaml"
}
unchanged() { cmp "$tree/package.json" "$STUB/package.orig"; }

reset
check "--help prints the procedure" bash -c "'$tree/scripts/bump-transitive.sh' --help | grep -q 'pnpm.overrides'"
check "a missing version refuses" says 'usage' bump postcss
check "bump an indirect dependency" bump postcss@8.5.6
check "the lockfile resolves the requested version" grep -qx '  postcss@8.5.6:' "$tree/pnpm-lock.yaml"
check "the override was present for the first install only" bash -c "grep -c 'postcss' '$STUB/calls' | grep -qx 1 && test \$(grep -c 'install --lockfile-only' '$STUB/calls') = 2"
check "package.json is restored byte for byte" unchanged
reset
check "a scoped package" bump @babel/core@7.26.0
check "the lockfile resolves the scoped version" grep -qx "  '@babel/core@7.26.0':" "$tree/pnpm-lock.yaml"
reset
touch "$STUB/relock-old"
check "a lockfile that falls back to the old version fails" says 'does not resolve postcss@8.5.6' bump postcss@8.5.6
check "the failed bump restored package.json" unchanged
reset
touch "$STUB/fail"
check "a failed install fails" says 'ERR_PNPM_FETCH_404' bump postcss@8.5.6
check "the failed install restored package.json" unchanged
reset
check "a package with an existing override refuses" says 'already overrides react' bump react@18.3.0

[[ $failures -eq 0 ]] && echo "bump-transitive: all cases pass"
exit "$failures"
