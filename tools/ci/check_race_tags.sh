#!/usr/bin/env bash
# Usage: tools/ci/check_race_tags.sh [repository root]
# A Tadoku API package whose library starts goroutines or imports sync must tag every go_test "race":
# .github/workflows/race-bazel.yaml race-tests every test with that tag.
set -euo pipefail

cd "${1:-$(git rev-parse --show-toplevel)}"
concurrent='(^|[;{[:space:]])go [[:alpha:]_(]|^[[:space:]]*(import[[:space:]]+)?([[:alnum:]_]+[[:space:]]+)?"sync(/atomic)?"[[:space:]]*$'
# ponytail: the Flipt SDK's WASM engine misses these tests' one-second startup timeouts under -race; tag it once the
# tests allow for that.
exempt='^services/tadoku-api/infra/flipt$'
missing=()
while IFS= read -r dir; do
  [[ $dir =~ $exempt ]] && continue
  build=$dir/BUILD.bazel
  grep -q '^go_test(' "$build" 2>/dev/null || continue
  # Comments are stripped first, so prose such as "// go to" does not count.
  find "$dir" -maxdepth 1 -name '*.go' ! -name '*_test.go' -exec sed 's#//.*##' {} + | grep -E "$concurrent" >/dev/null || continue
  # Every go_test in the package needs the tag, so dropping it from one of several is caught.
  awk '/^go_test\(/{t=1; tests++} {code=$0; sub(/#.*/, "", code)} t&&code~/"race"/{tagged[tests]=1} t&&/^\)/{t=0} END{exit length(tagged) != tests}' \
    "$build" || missing+=("$build")
done < <(find services/tadoku-api -name '*.go' ! -name '*_test.go' ! -path '*/generated/*' -exec dirname {} \; | sort -u)

if ((${#missing[@]})); then
  echo "These packages start goroutines or import sync; add tags = [\"race\"] to their go_test:" >&2
  printf '  %s\n' "${missing[@]}" >&2
  exit 1
fi
