#!/usr/bin/env bash
# Test for tools/ci/image_migrations.sh against a stand-in registry (testdata/image-migrations/bin/curl).
set -euo pipefail

root=$(git rev-parse --show-toplevel)
list=$root/tools/ci/image_migrations.sh
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/scripts/ops/testdata/image-migrations/bin:$PATH"

failures=0
# A failed case prints the end of its output; TEST_LOG keeps the full output of every case.
check() {
  local name=$1 output=$STUB/check.log
  shift
  if ! "$@" >"$output" 2>&1; then
    echo "FAIL: $name"
    tail -n 40 "$output" | cut -c1-500 | sed 's/^/  /'
    failures=$((failures + 1))
  fi
  cat "$output" >>"${TEST_LOG:-/dev/null}"
}
says() { # says <text> <command...>: the command fails and its output names the reason.
  local out
  if out=$("${@:2}" 2>&1); then echo "unexpected success: $out"; return 1; fi
  [[ $out == *"$1"* ]] || { echo "unexpected failure: $out"; return 1; }
}
# image <layer-dir>...: an image whose layers, bottom first, hold each directory's files.
image() {
  rm -rf "$STUB/blobs" && mkdir "$STUB/blobs"
  local dir digest layers=()
  for dir in "$@"; do
    tar -c -C "$dir" . >"$STUB/layer.tar"
    digest=sha256:$(sha256sum "$STUB/layer.tar" | cut -d' ' -f1)
    mv "$STUB/layer.tar" "$STUB/blobs/$digest"
    layers+=("$digest")
  done
  printf '%s\n' "${layers[@]}" | jq -R '{mediaType: "application/vnd.oci.image.layer.v1.tar", digest: .}' |
    jq -s '{layers: .}' >"$STUB/manifest.json"
}
layer() { # layer <name> <file=content>...
  mkdir -p "$STUB/$1/migrations"
  local pair
  for pair in "${@:2}"; do printf '%s' "${pair#*=}" >"$STUB/$1/migrations/${pair%%=*}"; done
  echo "$STUB/$1"
}
ref=registry.example/tadoku/migrations:tag

mkdir -p "$STUB/base/bin" && echo migrate >"$STUB/base/bin/migrate"
image "$STUB/base" "$(layer one 0001_a.up.sql='select 1;' 0002_b.up.sql='select 2;')"
check "lists the migrations of the top layer" bash -c "[[ \$('$list' '$ref') == \$'0001_a.up.sql\n0002_b.up.sql' ]]"
check "--sha256 hashes their contents" bash -c "'$list' --sha256 '$ref' | grep -qx \"\$(printf 'select 2;' | sha256sum | cut -d' ' -f1)  0002_b.up.sql\""

image "$(layer low 0001_a.up.sql='select 1;')" "$(layer high 0002_b.up.sql='select 2;')"
check "migrations spread over layers refuse" says 'more than one layer' "$list" --sha256 "$ref"
image "$(layer low2 0001_a.up.sql='select 1;')" "$(layer gone .wh.0001_a.up.sql=)"
check "a whiteout over migrations refuses" says 'more than one layer' "$list" "$ref"

[[ $failures -eq 0 ]] && echo "image-migrations: all cases pass"
exit "$failures"
