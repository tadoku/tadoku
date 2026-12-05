#!/usr/bin/env bash
# E2E test for scripts/webv3-release-gate.sh's test and preflight commands. pnpm is a stand-in that writes a
# Playwright report; certutil, openssl and curl are real, against a throwaway NSS database and a loopback TLS server.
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

# preflight: a runner whose NSS database trusts the CA and whose curl reaches the development base over TLS. A throwaway
# CA signs a loopback server's certificate; CURL_CA_BUNDLE stands in for the system bundle.
command -v certutil >/dev/null || { echo "The preflight cases need certutil: install libnss3-tools." >&2; exit 1; }
pki=$STUB/pki
mkdir -p "$pki" "$STUB/home/.pki/nssdb" "$STUB/www"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=gate-test-ca -keyout "$pki/ca.key" -out "$pki/ca.crt" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj /CN=127.0.0.1 -keyout "$pki/host.key" -out "$pki/host.csr" 2>/dev/null
openssl x509 -req -in "$pki/host.csr" -CA "$pki/ca.crt" -CAkey "$pki/ca.key" -CAcreateserial -days 1 \
  -extfile <(echo subjectAltName=IP:127.0.0.1) -out "$pki/host.crt" 2>/dev/null
touch "$STUB/www/healthz"
coproc SERVER {
  exec python3 -u -c 'import http.server, ssl, sys, functools
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=sys.argv[3])
server = http.server.HTTPServer(("127.0.0.1", 0), handler)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(sys.argv[1], sys.argv[2])
server.socket = context.wrap_socket(server.socket, server_side=True)
print(server.server_port, flush=True)
server.serve_forever()' "$pki/host.crt" "$pki/host.key" "$STUB/www" 2>/dev/null
}
server=$SERVER_PID
read -r port <&"${SERVER[0]}"
nss=sql:$STUB/home/.pki/nssdb
certutil -N -d "$nss" --empty-password
not_ca() { local out; out=$("$@" 2>&1) || true; [[ $out != *'CA bundle'* ]]; }
preflight() {
  HOME=$STUB/home GATE_BASE_URL=https://127.0.0.1:$port NODE_EXTRA_CA_CERTS=$pki/ca.crt CURL_CA_BUNDLE=$pki/ca.crt "$@"
}
check "preflight refuses an NSS database without the CA" says 'NSS database' preflight "$tool" preflight
certutil -A -d "$nss" -n 'Gate CA' -t ',,' -i "$pki/ca.crt"
check "preflight refuses the CA without SSL trust" says 'NSS database' preflight "$tool" preflight
certutil -M -d "$nss" -n 'Gate CA' -t 'C,,'
check "preflight passes a configured runner" prints 'trusts the Lab CA' preflight "$tool" preflight
check "preflight refuses a system bundle without the CA" says 'add the Lab CA to the system CA bundle' \
  preflight env CURL_CA_BUNDLE="$root/k8s/dev/base/lab-root-ca.crt" "$tool" preflight
check "preflight refuses an unreachable development base" says 'cannot reach' \
  preflight env GATE_BASE_URL=https://127.0.0.1:1 "$tool" preflight
check "and does not blame the CA bundle for it" not_ca preflight env GATE_BASE_URL=https://127.0.0.1:1 "$tool" preflight

if ((failures)); then
  echo "$failures webv3-release-gate checks failed" >&2
  exit 1
fi
echo "webv3-release-gate: all checks passed"
