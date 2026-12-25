#!/usr/bin/env bash
# Runs tools/ci/check_dev_base_schemas.sh with a stub kubectl, kubeconform and sleep. The kubeconform stub prints
# line N of the case's plan on its Nth run, repeating the last line, and fails like kubeconform v0.8.0 does.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/check_dev_base_schemas.sh"
stub=$(mktemp -d)
trap 'rm -rf -- "$stub"' EXIT
export STUB=$stub PATH="$stub:$PATH"
cat >"$stub/kubectl" <<'SH'
#!/usr/bin/env bash
echo "kind: Service"
exit "${RENDER_STATUS:-0}"
SH
cat >"$stub/kubeconform" <<'SH'
#!/usr/bin/env bash
grep -q 'kind: Service' || { echo "no manifests on stdin"; exit 1; }
echo run >>"$STUB/runs"
run=$(wc -l <"$STUB/runs") lines=$(wc -l <"$STUB/plan")
line=$(sed -n "$((run < lines ? run : lines))p" "$STUB/plan")
echo "$line"
[[ $line == *"Invalid: 0, Errors: 0"* ]]
SH
printf '#!/bin/sh\n' >"$stub/sleep"
chmod +x "$stub"/{kubectl,kubeconform,sleep}

failures=0
# expect <pass|fail> <kubeconform runs> <name> <plan line>...
expect() {
  local want=$1 want_runs=$2 name=$3 got=pass runs
  shift 3
  printf '%s\n' "$@" >"$stub/plan"
  : >"$stub/runs"
  "$script" >"$stub/out" 2>&1 || got=fail
  runs=$(wc -l <"$stub/runs")
  if [[ $got != "$want" || $runs -ne $want_runs ]]; then
    echo "FAIL: $name: got $got after $runs runs, want $want after $want_runs"
    cat "$stub/out"
    failures=$((failures + 1))
  fi
}

valid='Summary: 2 resources found parsing stdin - Valid: 1, Invalid: 0, Errors: 0, Skipped: 1'
invalid='Service a is invalid: additional properties not allowed. Valid: 1, Invalid: 1, Errors: 0, Skipped: 0'
refused='Service a failed validation: failed downloading schema at https://x: giving up after 3 attempt(s) Valid: 1, Invalid: 0, Errors: 1, Skipped: 0'
status='Service a failed validation: error while downloading schema at https://x - received HTTP status 429 Valid: 1, Invalid: 0, Errors: 1, Skipped: 0'
cut_off='Service a failed validation: failed parsing schema from https://x: unexpected EOF Valid: 1, Invalid: 0, Errors: 1, Skipped: 0'

expect pass 1 "valid manifests" "$valid"
expect pass 4 "each kind of failed download, then valid manifests" "$refused" "$status" "$cut_off" "$valid"
expect fail 4 "downloads that never succeed" "$refused"
expect fail 1 "an invalid manifest is not retried" "$invalid"
expect fail 2 "an invalid manifest after a failed download" "$refused" "$invalid"
expect fail 1 "an error that is no download" 'Service a: error unmarshalling resource Valid: 1, Invalid: 0, Errors: 1, Skipped: 0'
expect fail 1 "no resources" 'Summary: 0 resource found parsing stdin - Valid: 0, Invalid: 0, Errors: 0, Skipped: 0'
expect fail 1 "every resource skipped" 'Summary: 2 resources found parsing stdin - Valid: 0, Invalid: 0, Errors: 0, Skipped: 2'
RENDER_STATUS=1 expect fail 0 "a failed render" "$valid"

[[ $failures -eq 0 ]] && echo "check_dev_base_schemas: all cases pass"
exit "$failures"
