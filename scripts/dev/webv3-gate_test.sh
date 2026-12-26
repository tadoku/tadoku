#!/usr/bin/env bash
# Exercise every gate assignment against the real spec names and a new file.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
e2e=frontend/apps/webv3/e2e
git ls-files -- "$e2e/*.spec.ts" | sed "s|^$e2e/||" >"$tmp/files"
test -s "$tmp/files"
echo new-file.spec.ts >>"$tmp/files"
jq -Rn '[inputs | [., ., "chromium"], [., ., "webkit"]] | sort' <"$tmp/files" >"$tmp/all"
for slot in {1..6}; do
  node scripts/dev/webv3-gate/assign.mjs "$slot" <"$tmp/all" >"$tmp/$slot"
done
jq -s 'add | sort' "$tmp"/{1..6} >"$tmp/assigned"
diff -u "$tmp/all" "$tmp/assigned"
# The even slot must never start a second Vite server in this checkout.
jq -rs 'add | map(.[0]) | unique[]' "$tmp"/{2,4,6} >"$tmp/even"
while IFS= read -r file; do
  [[ $file == new-file.spec.ts ]] && continue
  test -f "$e2e/$file"
  if grep -qF fault-server "$e2e/$file"; then
    echo "$file would share Vite's working tree with another server" >&2
    exit 1
  fi
done <"$tmp/even"
echo 'All six Webv3 slots covered both projects and isolated Vite'
