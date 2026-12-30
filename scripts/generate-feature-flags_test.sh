#!/usr/bin/env bash
# Runs scripts/generate-feature-flags.py against throwaway repository roots.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/generate-feature-flags.py"
go_registry=services/tadoku-api/internal/featureflags/registry.go
failures=0

contract() {
  printf '{"booleanFlags": {%s}}\n' "$1" >feature-flags.contract.json
}

# expect <pass|fail> <name> <setup> [output that must appear]
expect() {
  local want=$1 name=$2 setup=$3 output=${4:-}
  local root got=pass log
  root=$(mktemp -d)
  log=$(mktemp)
  (
    cd "$root"
    contract '"some-flag": {"safeDefault": false}'
    python3 "$script" --root . >/dev/null
    eval "$setup"
  ) >"$log" 2>&1 || { echo "FAIL: $name: setup failed"; cat "$log"; failures=$((failures + 1)); return; }
  python3 "$script" --root "$root" --check >"$log" 2>&1 || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: $name: got $got, want $want"
    cat "$log"
    failures=$((failures + 1))
  elif [[ -n $output ]] && ! grep -qF -- "$output" "$log" "$root/$go_registry" 2>/dev/null; then
    echo "FAIL: $name: missing $output"
    cat "$log"
    failures=$((failures + 1))
  fi
  rm -rf "$root" "$log"
}

expect pass "generated registries" "true"
expect fail "flag added without regenerating" \
  "contract '\"some-flag\": {\"safeDefault\": false}, \"new-thing\": {\"safeDefault\": true}'" \
  "$go_registry is stale"
expect fail "hand-edited Go registry" "sed -i 's/safeDefault: false/safeDefault: true/' $go_registry" \
  "$go_registry is stale"
expect pass "flag added and regenerated" \
  "contract '\"some-flag\": {\"safeDefault\": false}, \"new-thing\": {\"safeDefault\": true}' && python3 '$script' --root ." \
  "NewThing"
expect fail "flag key that is not kebab case" \
  "contract '\"New_Thing\": {\"safeDefault\": true}'" "must be lower kebab case"
expect fail "safe default that is not a boolean" \
  "contract '\"new-thing\": {\"safeDefault\": \"no\"}'" "safeDefault must be true or false"

expect pass "two flags of different lengths generate gofmt-clean Go" \
  "contract '\"some-flag\": {\"safeDefault\": false}, \"new-thing\": {\"safeDefault\": true}' && python3 '$script' --root . && test -z \"\$(gofmt -l $go_registry)\""
expect fail "non-boolean serverOnly" \
  "contract '\"some-flag\": {\"safeDefault\": false, \"serverOnly\": \"true\"}'" "serverOnly must be true or false"
expect pass "server-only flags stay out of public decisions" \
  "contract '\"some-flag\": {\"safeDefault\": false}, \"private-flag\": {\"safeDefault\": false, \"serverOnly\": true}' &&
   python3 '$script' --root . && grep -q PrivateFlag $go_registry &&
   ! sed -n '/^type PublicDecisions/,$ p' $go_registry | grep -q PrivateFlag &&
   test -z \"\$(gofmt -l $go_registry)\"" "SomeFlag: e.Boolean(ctx, SomeFlag, actor)"
expect pass "empty contract generates gofmt-clean Go" \
  "contract '' && python3 '$script' --root . && test -z \"\$(gofmt -l $go_registry)\"" \
  "type PublicDecisions map[string]any"
expect pass "generated public decisions" "true" "SomeFlag: e.Boolean(ctx, SomeFlag, actor)"
expect pass "public decision fields in oapi-codegen's order, by JSON name" \
  "contract '\"some-flag\": {\"safeDefault\": false}, \"new-thing\": {\"safeDefault\": true}' && python3 '$script' --root . && grep -A1 '^type PublicDecisions' $go_registry | grep -q NewThing"

[[ $failures -eq 0 ]] && echo "generate-feature-flags: all cases pass"
exit "$failures"
