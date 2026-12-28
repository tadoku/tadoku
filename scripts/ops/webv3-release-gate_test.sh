#!/usr/bin/env bash
# E2E test for scripts/webv3-release-gate.sh's deploy, test, preflight, verify and tagged commands. pnpm is a stand-in that writes a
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
if [[ " $* " == *" --list "* ]]; then
  cat "$STUB/list.json"
  exit
fi
echo "$*" >"$STUB/args"
mkdir -p "$PLAYWRIGHT_OUTPUT_DIR"
if [[ -n ${GATE_PLAN_SHA:-} ]]; then
  # Run every project of every file the command actually assigned us.
  last=${!#}
  jq --rawfile files "${last#--test-list=}" '.suites[].specs |= map(select(.file as $f | $files | split("\n") | index($f)))' \
    "$STUB/list.json" >"$PLAYWRIGHT_OUTPUT_DIR/results.json"
else
  cp "$STUB/report.json" "$PLAYWRIGHT_OUTPUT_DIR/results.json"
fi
EOF
chmod +x "$STUB/bin/pnpm"
report() {
  jq -n --arg status "$1" --argjson tags "${2:-[]}" \
    '{stats: {}, suites: [{specs: [{file: "a.spec.ts", title: "a test", tags: $tags, tests: [{status: $status}]}]}]}' \
    >"$STUB/report.json"
}

evidence=$STUB/evidence
mkdir -p "$evidence"
printf 'ROUTE=r1\nWEBV3_BASE_URL=https://r1.next.tadoku.lab\nTADOKU_API_URL=https://r1.tadoku.lab/api/internal\n' \
  >"$evidence/route.env"
fixtures=(E2E_READER_EMAIL=reader@tadoku.app E2E_READER_PASSWORD=p E2E_SECOND_EMAIL=dev@tadoku.app E2E_SECOND_PASSWORD=p)
gate() { env -u NODE_EXTRA_CA_CERTS -u TADOKU_DEV_READER_EMAIL -u TADOKU_DEV_ADMIN_EMAIL "${fixtures[@]}" "$@"; }
suite_ran() { [[ -f $STUB/ca ]]; }
not_run() { rm -f "$STUB/ca"; "$@"; local status=$?; ! suite_ran && return "$status"; }

check "--help prints the commands" prints 'preflight' "$tool" --help
check "an unknown command prints usage and fails" says 'Usage:' "$tool" promote

report passed
check "the suite passes with the development fixtures" gate "$tool" test "$evidence"
check "manual runs keep the complete suite" test "$(cat "$STUB/args")" = "--filter webv3 test:e2e"
# The second shard gets the second and fifth files in sorted order, with
# every browser project and test in those files.
jq -n '{suites: [{specs: [(("e", "a", "d", "b", "c") as $id |
  {file: ($id + ".spec.ts"), id: $id, tests: [{projectName: "chromium", status: "expected"}]}),
  {file: "b.spec.ts", id: "more", tests: [{projectName: "webkit", status: "expected"}]}]}]}' >"$STUB/list.json"
jq '.suites[0].specs |= map(select(.file == "b.spec.ts" or .file == "e.spec.ts"))' \
  "$STUB/list.json" >"$STUB/report.json"
from_subdirectory() (cd "$root/scripts" && gate GATE_SHARD=2/3 "$tool" test "$evidence")
check "a valid shard passes from a subdirectory" from_subdirectory
check "Playwright receives the list" test "$(cat "$STUB/args")" = "--filter webv3 test:e2e --test-list=$(realpath "$evidence/files.txt")"
check "spread sorted files across shards" diff -u <(printf 'b.spec.ts\ne.spec.ts\n') "$evidence/files.txt"
jq '.suites[0].specs |= map(select(.id != "more"))' "$STUB/report.json" >"$STUB/missing.json"
mv "$STUB/missing.json" "$STUB/report.json"
check "a missing browser project fails the gate" says 'did not match' gate GATE_SHARD=2/3 "$tool" test "$evidence"
cp "$STUB/list.json" "$STUB/report.json"
check "extra tests fail the gate" says 'did not match' gate GATE_SHARD=2/3 "$tool" test "$evidence"
jq '.suites[0].specs |= map(select(.id == "b"))' "$STUB/list.json" >"$STUB/report.json"
check "a missing browser test fails the gate" says 'did not match' gate GATE_SHARD=2/3 "$tool" test "$evidence"
rm "$STUB/list.json"
check "discovery failure stops the gate" says 'could not list' gate GATE_SHARD=2/3 "$tool" test "$evidence"
echo '{"suites":[]}' >"$STUB/list.json"
check "empty discovery fails the gate" says 'No test files' gate GATE_SHARD=2/3 "$tool" test "$evidence"
# Drive the six real selectors against one discovered suite and combine
# what the stand-in executed. Cover both browsers and unknown files.
jq -n '{suites: [{specs: [range(18) as $i | {file: ("new-" + ($i|tostring) + ".spec.ts"),
  id: ("id-" + ($i|tostring)), tests: [{projectName:"chromium", status:"expected"},
  {projectName:"webkit", status:"expected"}]}]}]}' >"$STUB/list.json"
# Only one process per runner may start Vite in the shared checkout.
jq '.suites[0].specs += (["outages", "home", "admin-languages", "long-content", "home-history"] |
  map({file:(. + ".spec.ts"), id:., tests:[{projectName:"chromium",status:"expected"}]}))' \
  "$STUB/list.json" >"$STUB/with-vite.json"
mv "$STUB/with-vite.json" "$STUB/list.json"
gate "$tool" discover >"$STUB/discovered.json"
plan=$(sha256sum "$STUB/discovered.json" | cut -d' ' -f1)
for slot in {1..6}; do
  check "shadow slot $slot" gate GATE_PLAN_SHA="$plan" GATE_SHARD="$slot/6" "$tool" test "$evidence"
  mv "$evidence/ran.json" "$STUB/ran-$slot.json"
done
check "paired processes never both start Vite" jq -es \
  'add | all(.[0] | test("^(outages|home|admin-languages|long-content|home-history)\\.spec") | not)' \
  "$STUB"/ran-{2,4,6}.json
jq -s 'add | sort' "$STUB"/ran-*.json >"$STUB/combined.json"
check "all projects exactly once" diff -u "$STUB/discovered.json" "$STUB/combined.json"
jq '.suites[0].specs |= .[1:]' "$STUB/list.json" >"$STUB/changed.json"
mv "$STUB/changed.json" "$STUB/list.json"
check "changed discovery stops the shadow gate" says 'Discovery differs' gate GATE_PLAN_SHA="$plan" GATE_SHARD=1/6 "$tool" test "$evidence"

report passed
for shard in 0/3 4/3 2/0 bad; do
  check "reject invalid shard $shard" not_run says "Invalid GATE_SHARD" gate GATE_SHARD="$shard" "$tool" test "$evidence"
done
check "restore the complete suite" gate "$tool" test "$evidence"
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
# The NSS database must trust the repository's Lab CA. NODE_EXTRA_CA_CERTS is a system bundle whose first certificate is
# another CA, as on the T3 VMs.
lab_ca=$root/k8s/dev/base/lab-root-ca.crt
cat "$pki/ca.crt" "$lab_ca" >"$pki/bundle.crt"
preflight() {
  HOME=$STUB/home GATE_BASE_URL=https://127.0.0.1:$port NODE_EXTRA_CA_CERTS=$pki/bundle.crt CURL_CA_BUNDLE=$pki/ca.crt "$@"
}
check "preflight refuses an NSS database without the CA" says 'NSS database' preflight "$tool" preflight
certutil -A -d "$nss" -n 'Other CA' -t 'C,,' -i "$pki/ca.crt"
check "preflight refuses an NSS database that trusts only another CA" says 'NSS database' preflight "$tool" preflight
certutil -D -d "$nss" -n 'Other CA'
certutil -A -d "$nss" -n 'Lab CA' -t ',,' -i "$lab_ca"
check "preflight refuses the CA without SSL trust" says 'NSS database' preflight "$tool" preflight
certutil -M -d "$nss" -n 'Lab CA' -t 'C,,'
check "preflight passes a configured runner" prints 'trusts the Lab CA' preflight "$tool" preflight
check "preflight refuses a system bundle without the CA" says 'add the Lab CA to the system CA bundle' \
  preflight env CURL_CA_BUNDLE="$lab_ca" "$tool" preflight
check "preflight refuses an unreachable development base" says 'cannot reach' \
  preflight env GATE_BASE_URL=https://127.0.0.1:1 "$tool" preflight
check "and does not blame the CA bundle for it" not_ca preflight env GATE_BASE_URL=https://127.0.0.1:1 "$tool" preflight

# verify writes tested_digest only when the suite passed and the development base stayed on the candidate. Its
# kubectl is a stand-in that reports a base already on the candidate.
candidate=sha256:$(printf '%064d' 1)
image=ghcr.io/tadoku/tadoku/frontend-webv3@$candidate
mkdir -p "$STUB/verify-bin"
cat >"$STUB/verify-bin/kubectl" <<EOF
#!/usr/bin/env bash
case "\$*" in
  *deployment*) echo '{"metadata": {"generation": 2}, "status": {"observedGeneration": 2, "updatedReplicas": 1,
    "readyReplicas": 1, "availableReplicas": 1, "replicas": 1}, "spec": {"replicas": 1,
    "template": {"spec": {"containers": [{"name": "frontend-webv3", "image": "$image"}]}}}}' ;;
  *pods*) echo '{"items": [{"metadata": {"uid": "a"}, "status": {"phase": "Running",
    "containerStatuses": [{"name": "frontend-webv3", "imageID": "$image"}]}}]}' ;;
esac
EOF
chmod +x "$STUB/verify-bin/kubectl"
# verify_case <name> <pass|fail> <suite.json contents, or empty for none>
verify_case() {
  local name=$1 want=$2 suite=$3 evidence status=0
  evidence=$(mktemp -d "$STUB/evidence.XXXX")
  # The base before the suite is the stand-in's state, which verify records as base-after.json.
  PATH="$STUB/verify-bin:$PATH" KUBECONFIG='' GITHUB_OUTPUT='' "$tool" verify "$candidate" "$evidence" >/dev/null 2>&1 || true
  [[ -s $evidence/base-after.json ]] || { echo "FAIL: $name: the stand-in produced no base state"; failures=$((failures + 1)); return; }
  mv "$evidence/base-after.json" "$evidence/base-before.json"
  [[ -z $suite ]] || echo "$suite" >"$evidence/suite.json"
  PATH="$STUB/verify-bin:$PATH" KUBECONFIG='' GITHUB_OUTPUT="$evidence/output" "$tool" verify "$candidate" "$evidence" \
    >"$evidence/log" 2>&1 || status=$?
  # A pass exits 0 and writes the digest; a failure does neither.
  local exited=fail wrote=fail
  ((status == 0)) && exited=pass
  grep -qx "tested_digest=$candidate" "$evidence/output" 2>/dev/null && wrote=pass
  if [[ $exited != "$want" || $wrote != "$want" ]]; then
    echo "FAIL: $name: want $want, exit status $status, digest written: $wrote"
    cat "$evidence/log"
    failures=$((failures + 1))
  fi
}
verify_case "verify writes the digest after a passed suite" pass '{"passed": true}'
verify_case "verify refuses a failed suite" fail '{"passed": false}'
verify_case "verify refuses a missing suite result" fail ''
verify_case "verify refuses an unreadable suite result" fail 'not json'

# deploy starts the branch while the development base still rolls out. Its kubectl reports a base on another image until
# dev up ran, then on the image in $STUB/settles-on, and its curl is that base serving the branch's route.
mkdir -p "$STUB/deploy-bin" "$STUB/deploy"
export candidate
cp "$root/scripts/ops/testdata/webv3-release-gate/kubectl" "$STUB/deploy-bin/kubectl"
cat >"$STUB/deploy-bin/dev" <<EOF
#!/usr/bin/env bash
case "\$*" in
  up*) touch "$STUB/dev-up"
    echo up >>"$STUB/dev-up-calls"
    if [[ -f "$STUB/jobs" ]]; then echo 'dev: task tenant did not complete within 5m'; exit 7; fi
    attempt=\$(wc -l <"$STUB/dev-up-calls")
    if ((attempt <= \$(cat "$STUB/webhook-outage" 2>/dev/null || echo 0))); then
      printf 'dev: kubectl create -f -: exit status 1: ' >&2
      if ((attempt == 2)); then echo 'Warning: deprecated API' >&2; fi
      echo 'Error from server (InternalError): Internal error occurred:' \\
        'failed calling webhook "webhook.cert-manager.io": failed to call webhook: connect: no route to host' >&2
      exit 1
    fi ;;
  *next.tadoku.lab*) echo https://r1.next.tadoku.lab/ ;;
  url*) echo https://r1.tadoku.lab/ ;;
esac
EOF
cat >"$STUB/deploy-bin/curl" <<'EOF'
#!/usr/bin/env bash
printf 'x-dev-backend: frontend-webv3.tdk-dev-frontend-webv3.svc.cluster.local\r\nx-dev-selected: r1\r\n'
EOF
chmod +x "$STUB/deploy-bin/kubectl" "$STUB/deploy-bin/dev" "$STUB/deploy-bin/curl"
ln -s "$(type -P true)" "$STUB/deploy-bin/sleep"
deploy() {
  rm -f "$STUB/dev-up" "$STUB/dev-up-calls" "$STUB/fail-read" "$STUB/deploy"/dev-up*.log
  if [[ -n ${2:-} ]]; then echo "$2" >"$STUB/fail-read"; fi
  echo "$1" >"$STUB/settles-on"
  PATH="$STUB/deploy-bin:$PATH" KUBECONFIG='' GATE_BASE_WAIT_SECONDS=${3:-0} \
    "$tool" deploy "$candidate" "$STUB/deploy"
}
touch "$STUB/auth-rolling"
check "deploy refuses an unfinished account rollout" says "account rollout timed out" deploy "$candidate"
rm "$STUB/auth-rolling"
echo '{"items":[{"metadata":{"uid":"first"},"status":{"conditions":[{"type":"Ready","status":"True"}],
  "containerStatuses":[{"name":"sidecar","restartCount":9},{"name":"tadoku-api","restartCount":0,"message":"private"}]}}]}' >"$STUB/api"
check "deploy starts the branch before the base settles" prints "The development base runs $candidate" deploy "$candidate"
check "deploy saves only branch API pod evidence" jq -e '. == [{"uid":"first","ready":true,"restarts":0}]' "$STUB/deploy/api-before.json"
mkdir "$STUB/handoff"
echo 'ROUTE=gha-webv3-gate-1-2-abcdef01' >"$STUB/handoff/route.env"
printf '#!/bin/sh\necho webv3-gate-1-2-3\n' >"$STUB/deploy-bin/git"
chmod +x "$STUB/deploy-bin/git"
handoff() {
  PATH="$STUB/deploy-bin:$PATH" KUBECONFIG='' GATE_OWNER=gha GATE_SHARD=1/3 GITHUB_RUN_ID=2 GITHUB_RUN_ATTEMPT=3 \
    GITHUB_SHA=test "$tool" handoff "$STUB/handoff"
}
echo '{"items":[{"metadata":{"uid":"second"},"status":{"conditions":[{"type":"Ready","status":"False"}],
  "containerStatuses":[{"name":"tadoku-api","restartCount":2}]}}]}' >"$STUB/api"
check "handoff works without a suite result" prints true handoff
check "handoff records a replacement pod before teardown" jq -e '. == [{"uid":"second","ready":false,"restarts":2}]' \
  "$STUB/handoff/api-after.json"
echo '{"items":[]}' >"$STUB/api"
check "teardown with no pods" prints true handoff
check "empty snapshot" jq -e '. == []' "$STUB/handoff/api-after.json"
rm "$STUB/api"
check "an unavailable API snapshot does not prevent teardown" prints true handoff
check "an unavailable snapshot is distinct from no pods" grep -qx null "$STUB/handoff/api-after.json"
ln -sf /dev/full "$STUB/handoff/api-after.json"
check "teardown despite a failed snapshot write" prints true handoff
rm "$STUB/deploy-bin/git"
tenant_failure() {
  local out code=0
  echo "$1" >"$STUB/jobs"
  out=$(deploy "$candidate" 2>&1) || code=$?
  rm "$STUB/jobs"
  [[ $code == 7 && $out == *'task tenant did not complete'* && $out == *"$2"* && $out != *private* ]] &&
    dev_up_ran 1
}
dev_up_ran() { [[ $(wc -l <"$STUB/dev-up-calls") == "$1" ]]; }
webhook_outage() {
  local out code=0
  echo "$1" >"$STUB/webhook-outage"
  out=$(deploy "$candidate" 2>&1) || code=$?
  rm "$STUB/webhook-outage"
  [[ $code == "$2" && $out == *'failed calling webhook'* && $out == *"$3"* ]] && dev_up_ran "$4" ||
    { echo "exit $code after $(wc -l <"$STUB/dev-up-calls") dev up calls: $out"; return 1; }
}
check "a missing tenant job preserves the setup failure" tenant_failure '{"items":[]}' 'Tenant job unavailable'
check "pending setup reports active jobs without a failure" tenant_failure \
  '{"items":[{"status":{"active":1}}]}' '"active":1,"ready":0,"succeeded":0,"failed":0'
check "a failed tenant reports only safe reasons" tenant_failure \
  '{"items":[{"status":{"failed":1,"conditions":[{"type":"Failed","status":"True","reason":"DeadlineExceeded","message":"private"},{"type":"FailureTarget","status":"True","reason":"private"}]}}]}' \
  'DeadlineExceeded'
check "deploy rides out an admission webhook outage that ends" webhook_outage 1 0 "The development base runs $candidate" 2
check "deploy keeps the failed attempt after recovery" grep -q 'failed calling webhook' "$STUB/deploy/dev-up-failed-1.log"
check "deploy retries after a warning and gives up after three webhook failures" webhook_outage 99 1 'Gave up' 3
check "deploy keeps the warning from the second attempt" grep -q 'Warning:' "$STUB/deploy/dev-up-failed-2.log"
check "the last failure stays in dev-up.log" grep -q 'failed calling webhook' "$STUB/deploy/dev-up.log"
check "deploy refuses a base that settles on another image" says "never settled on $candidate" \
  deploy "sha256:$(printf '%064d' 3)"

for resource in deployment pods; do
  check "deploy rejects valid JSON from a failed $resource read" says "never settled on $candidate: unreadable" \
    deploy "$candidate" "$resource"
  check "deploy retries a failed $resource read" prints "Waiting for the development base" \
    deploy "$candidate" "$resource" 30
done

# tagged reads a tag until it names the digest. Its docker serves one line of $STUB/reads per read and repeats the
# last; an empty line is a failed read and "failed <digest>" one that still prints a digest. Nothing here reaches a
# registry.
mkdir -p "$STUB/tag-bin"
cat >"$STUB/tag-bin/docker" <<'EOF'
#!/usr/bin/env bash
[[ "$*" == "buildx imagetools inspect example.test/webv3:prod --format {{json .Manifest.Digest}}" ]] || exit 2
echo read >>"$STUB/read-count"
digest=$(head -n 1 "$STUB/reads")
[[ $(wc -l <"$STUB/reads") == 1 ]] || sed -i 1d "$STUB/reads"
[[ -n $digest ]] || { echo "unauthorized" >&2; exit 1; }
printf '"%s"\n' "${digest#failed }"
[[ $digest != failed* ]]
EOF
chmod +x "$STUB/tag-bin/docker"
ln -s "$(type -P true)" "$STUB/tag-bin/sleep"
stale=sha256:$(printf '%064d' 4)
# tagged <wait seconds> <reads...>
tagged() {
  local wait=$1
  shift
  printf '%s\n' "$@" >"$STUB/reads"
  rm -f "$STUB/read-count" "$STUB/summary"
  PATH="$STUB/tag-bin:$PATH" GATE_TAG_WAIT_SECONDS=$wait GITHUB_STEP_SUMMARY=$STUB/summary \
    "$tool" tagged example.test/webv3:prod "${WANT:-$candidate}"
}
reads() { [[ $(wc -l <"$STUB/read-count") == "$1" ]]; }
check "tagged passes a tag that names the digest" prints "example.test/webv3:prod names $candidate" tagged 60 "$candidate"
check "and reads it once" reads 1
check "and reports the digest in the summary" grep -qxF -- "- prod: \`$candidate\`" "$STUB/summary"
check "tagged waits out a stale first read" prints "example.test/webv3:prod names $candidate" tagged 60 "$stale" "$candidate"
check "and stops at the first match" reads 2
check "tagged waits out a failed first read" prints "example.test/webv3:prod names $candidate" tagged 60 '' "$candidate"
check "tagged refuses a persistent mismatch" says "names $stale, not the tested $candidate" tagged 0 "$stale"
check "and reports the stale digest in the summary" grep -qxF -- "- prod: \`$stale\`" "$STUB/summary"
check "tagged refuses a tag that stays unreadable" says "names nothing readable, not the tested $candidate" tagged 0 ''
check "and reports that in the summary" grep -qxF -- '- prod: `unreadable`' "$STUB/summary"
check "tagged refuses a failed read that prints the digest" says "names nothing readable" tagged 0 "failed $candidate"
check "and reads again after one" prints "example.test/webv3:prod names $candidate" tagged 60 "failed $candidate" "$candidate"
check "which takes two reads" reads 2
check "tagged never accepts a near match" says "not the tested $candidate" tagged 0 "${candidate}0"
malformed() { WANT=sha256:short tagged 0 "$candidate"; }
check "tagged refuses a malformed digest" says "is not an image digest" malformed
check "and reads nothing" test ! -e "$STUB/read-count"

if ((failures)); then
  echo "$failures webv3-release-gate checks failed" >&2
  exit 1
fi
echo "webv3-release-gate: all checks passed"
