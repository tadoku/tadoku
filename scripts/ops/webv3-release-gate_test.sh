#!/usr/bin/env bash
# E2E test for scripts/webv3-release-gate.sh's test and preflight commands. pnpm is a stand-in that writes a
# Playwright report; certutil, openssl and curl are real, against a throwaway NSS database and a loopback server.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tool=$root/scripts/webv3-release-gate.sh
STUB=$(mktemp -d)
export STUB PATH="$STUB/bin:$PATH"
server=''
cleanup() {
  [[ -z $server ]] || kill "$server" 2>/dev/null || true
  rm -rf "$STUB"
}
trap cleanup EXIT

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
prints() {
  local out
  out=$("${@:2}" 2>&1) || { echo "failed: $out"; return 1; }
  [[ $out == *"$1"* ]] || { echo "missing '$1' in: $out"; return 1; }
}

# The stand-in suite reports $STUB/report.json and records the CA file Node would trust.
mkdir -p "$STUB/bin"
cat >"$STUB/bin/pnpm" <<'EOF'
#!/usr/bin/env bash
echo "${NODE_EXTRA_CA_CERTS:-unset}" >"$STUB/ca"
mkdir -p "$PLAYWRIGHT_OUTPUT_DIR"
cp "$STUB/report.json" "$PLAYWRIGHT_OUTPUT_DIR/results.json"
EOF
chmod +x "$STUB/bin/pnpm"
report() {
  jq -n --arg status "$1" --argjson tags "${2:-[]}" \
    '{stats: {}, suites: [{specs: [{file: "a.spec.ts", title: "a test", tags: $tags, tests: [{status: $status}]}]}]}' \
    >"$STUB/report.json"
}

evidence=$STUB/evidence
mkdir -p "$evidence"
printf 'ROUTE=r1\nWEBV3_BASE_URL=https://r1.next.tadoku.dev.lab\nTADOKU_API_URL=https://r1.tadoku.dev.lab/api/internal\n' \
  >"$evidence/route.env"
fixtures=(E2E_READER_EMAIL=reader@tadoku.app E2E_READER_PASSWORD=p E2E_SECOND_EMAIL=dev@tadoku.app E2E_SECOND_PASSWORD=p)
gate() { env -u NODE_EXTRA_CA_CERTS -u TADOKU_DEV_READER_EMAIL -u TADOKU_DEV_ADMIN_EMAIL "${fixtures[@]}" "$@"; }
suite_ran() { [[ -f $STUB/ca ]]; }
not_run() { rm -f "$STUB/ca"; "$@"; local status=$?; ! suite_ran && return "$status"; }

check "--help prints the commands" prints 'preflight' "$tool" --help
check "an unknown command prints usage and fails" says 'Usage:' "$tool" promote

report passed
check "the suite passes with the development fixtures" gate "$tool" test "$evidence"
check "Node trusts the repository's Lab CA by default" test "$(cat "$STUB/ca")" = "$root/k8s/dev/base/lab-root-ca.crt"
check "a caller's NODE_EXTRA_CA_CERTS is kept" gate NODE_EXTRA_CA_CERTS=/etc/ca.crt "$tool" test "$evidence"
check "and reaches the suite" test "$(cat "$STUB/ca")" = /etc/ca.crt
check "a real reader email is refused before the suite runs" not_run says 'not a development fixture identity' \
  gate E2E_READER_EMAIL=someone@gmail.com "$tool" test "$evidence"
check "a real admin email is refused before the suite runs" not_run says 'E2E_SECOND_EMAIL' \
  gate E2E_SECOND_EMAIL=someone@gmail.com "$tool" test "$evidence"
check "the seed's fixture overrides are accepted" \
  gate TADOKU_DEV_READER_EMAIL=r@example.test E2E_READER_EMAIL=r@example.test "$tool" test "$evidence"
report skipped
check "an untagged skip fails the gate" says 'skipped tests the gate requires' gate "$tool" test "$evidence"
report skipped '["@no-branch-tenant"]'
check "a @no-branch-tenant skip passes" gate "$tool" test "$evidence"

# preflight: a runner whose NSS database trusts the Lab CA and whose curl reaches the development base.
mkdir -p "$STUB/home/.pki/nssdb" "$STUB/www"
certutil -N -d "sql:$STUB/home/.pki/nssdb" --empty-password
touch "$STUB/www/healthz"
coproc SERVER { exec python3 -u -m http.server --bind 127.0.0.1 --directory "$STUB/www" 0 2>&1; }
server=$SERVER_PID
read -r line <&"${SERVER[0]}"
port=$(sed -E 's/.* port ([0-9]+) .*/\1/' <<<"$line")
preflight() { HOME=$STUB/home GATE_BASE_URL=http://127.0.0.1:$port NODE_EXTRA_CA_CERTS=$root/k8s/dev/base/lab-root-ca.crt "$@"; }
check "preflight refuses an NSS database without the Lab CA" says 'NSS database' preflight "$tool" preflight
certutil -A -d "sql:$STUB/home/.pki/nssdb" -n 'Lab CA Root' -t 'C,,' -i "$root/k8s/dev/base/lab-root-ca.crt"
check "preflight passes a configured runner" prints 'trusts the Lab CA' preflight "$tool" preflight
check "preflight refuses an unreachable development base" says 'system CA bundle' \
  preflight env GATE_BASE_URL=http://127.0.0.1:1 "$tool" preflight

if ((failures)); then
  echo "$failures webv3-release-gate checks failed" >&2
  exit 1
fi
echo "webv3-release-gate: all checks passed"
