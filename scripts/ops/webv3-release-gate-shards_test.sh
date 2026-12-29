#!/usr/bin/env bash
# Tests frontend/apps/webv3/e2e/release-gate-shards.jq, which splits the release gate's cases across three shards.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
failed=0
split() {
  jq -c --argjson index "$1" --argjson count 3 -f "$root/frontend/apps/webv3/e2e/release-gate-shards.jq" \
    --slurpfile weights "$dir/weights.json" "$dir/cases.json"
}
check() {
  local name=$1 got=$2 want=$3
  if [[ $got == "$want" ]]; then echo "ok: $name"; else echo "FAIL: $name: got $got, want $want"; failed=1; fi
}

# heavy.spec.ts outweighs the rest. new.spec.ts has no recorded time and counts as the median (6 s);
# gone.spec.ts was removed but still sets that median.
echo '{"heavy.spec.ts": 30, "a.spec.ts": 5, "b.spec.ts": 4, "c.spec.ts": 6, "gone.spec.ts": 99}' >"$dir/weights.json"
jq -n '[("a", "b", "c", "heavy", "new") as $f | ["\($f).spec.ts", $f, "chromium"]]
  + [["heavy.spec.ts", "heavy-webkit", "webkit"]] | sort' >"$dir/cases.json"
for shard in 1 2 3; do split "$shard" >"$dir/$shard.json"; done
check "the slowest file runs alone, with every project" "$(jq -c 'map(.[1])' "$dir/1.json")" '["heavy","heavy-webkit"]'
check "lighter files fill the least loaded shard" "$(jq -c 'map(.[0])' "$dir/2.json")" '["a.spec.ts","c.spec.ts"]'
check "a file without a time counts as the median" "$(jq -c 'map(.[0])' "$dir/3.json")" '["b.spec.ts","new.spec.ts"]'
check "every case runs exactly once" "$(jq -sc 'add | sort' "$dir"/[123].json)" "$(jq -c . "$dir/cases.json")"

rm "$dir/weights.json"
if split 1 >/dev/null 2>&1; then check "a missing weights file fails" passed failed; else echo "ok: a missing weights file fails"; fi

((failed == 0)) && echo "webv3-release-gate-shards: all checks passed"
exit "$failed"
