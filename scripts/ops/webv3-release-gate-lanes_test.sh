#!/usr/bin/env bash
# E2E test for scripts/webv3-release-gate.sh with GATE_LANES=2: job i of n runs shards 2i-1 and 2i of 2n at once, each
# on its own branch and evidence directory. pnpm, dev, kubectl and curl are stand-ins; nothing reaches a cluster.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tool=$root/scripts/webv3-release-gate.sh
real_git=$(type -P git)
STUB=$(mktemp -d)
export STUB PATH="$STUB/bin:$PATH"
trap 'rm -rf "$STUB"' EXIT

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
not_run() { rm -f "$STUB/ran"; "$@"; local status=$?; [[ ! -f $STUB/ran ]] && return "$status"; }

# The stand-in suite reports the listed files' tests once $STUB/expected-runs runs have started, so lanes that run in
# turn time out. A run whose evidence directory has a $STUB/fail-<name> file fails after reporting.
mkdir -p "$STUB/bin"
cat >"$STUB/bin/pnpm" <<'EOF'
#!/usr/bin/env bash
[[ -z ${KUBECONFIG:-} ]] || exit 4
if [[ " $* " == *" --list "* ]]; then
  cat "$STUB/list.json"
  exit
fi
touch "$STUB/ran"
lane=$(basename "$(dirname "$PLAYWRIGHT_OUTPUT_DIR")")
touch "$STUB/started.$lane"
started() {
  [[ -z ${AFTER_POLL:-} || -f $STUB/polled ]] &&
    (($(find "$STUB" -maxdepth 1 -name 'started.*' | wc -l) >= $(<"$STUB/expected-runs")))
}
for _ in {1..100}; do started && break; /bin/sleep 0.1; done
started || exit 3
if [[ -n ${REPLACE_WITH:-} ]]; then
  trap 'touch "$STUB/stopped.$lane"; exit 1' TERM
  touch "$STUB/running.$lane"
  /bin/sleep 3
fi
mkdir -p "$PLAYWRIGHT_OUTPUT_DIR"
args="$*"
jq --rawfile files "${args##*--test-list=}" '.suites[0].specs |= map(select(.file as $f | $files | split("\n") | index($f)))' \
  "$STUB/list.json" >"$PLAYWRIGHT_OUTPUT_DIR/results.json"
[[ ! -f $STUB/fail-$lane ]]
EOF
chmod +x "$STUB/bin/pnpm"
jq -n '{suites: [{specs: [(("e", "a", "d", "b", "c") as $id |
  {file: ($id + ".spec.ts"), id: $id, tests: [{projectName: "chromium", status: "expected"}]})]}]}' >"$STUB/list.json"
route='ROUTE=r1\nWEBV3_BASE_URL=https://r1.next.tadoku.lab\nTADOKU_API_URL=https://r1.tadoku.lab/api/internal\n'
fixtures=(E2E_READER_EMAIL=reader@tadoku.app E2E_READER_PASSWORD=p E2E_SECOND_EMAIL=dev@tadoku.app E2E_SECOND_PASSWORD=p)
gate=(env -u TADOKU_DEV_READER_EMAIL -u TADOKU_DEV_ADMIN_EMAIL "${fixtures[@]}")
lanes() { "${gate[@]}" GATE_LANES=2 GATE_SHARD=2/2 GITHUB_RUN_ID=7 GITHUB_RUN_ATTEMPT="${ATTEMPT:-1}" "$@"; }
# runs <count> <command...>: run with the stand-in suite expecting <count> runs at once.
runs() {
  rm -f "$STUB"/started.*
  echo "$1" >"$STUB/expected-runs"
  "${@:2}"
}

for shard in 3 4; do
  mkdir -p "$STUB/single/$shard" "$STUB/lanes/$shard"
  printf "$route" >"$STUB/single/$shard/route.env"
  printf "$route" >"$STUB/lanes/$shard/route.env"
  check "shard $shard of 4 passes alone" runs 1 "${gate[@]}" GATE_SHARD=$shard/4 "$tool" test "$STUB/single/$shard"
done
check "job 2 of 2 tests shards 3 and 4 of 4 at once" runs 2 lanes "$tool" test "$STUB/lanes"
for shard in 3 4; do
  check "lane $shard gets shard $shard of 4's files" diff -u "$STUB/single/$shard/files.txt" "$STUB/lanes/$shard/files.txt"
done
touch "$STUB/fail-4"
check "a failing lane fails the job" says 'The suite exited 1' runs 2 lanes "$tool" test "$STUB/lanes"
rm "$STUB/fail-4"
for count in 0 10 x; do
  check "reject GATE_LANES=$count" not_run says 'Invalid GATE_LANES' lanes GATE_LANES=$count "$tool" test "$STUB/lanes"
done
check "lanes need the workflow run" not_run says 'GITHUB_RUN_ID' lanes GITHUB_RUN_ID= "$tool" test "$STUB/lanes"

# verify passes only when every lane's suite passed and the base held, and then writes the digest once.
candidate=sha256:$(printf '%064d' 1)
export candidate
mkdir -p "$STUB/verify-bin"
cp "$root/scripts/ops/testdata/webv3-release-gate/verify-kubectl" "$STUB/verify-bin/kubectl"
verify_lanes() {
  local evidence=$STUB/verify shard
  rm -rf "$evidence"
  for shard in 3 4; do
    mkdir -p "$evidence/$shard"
    PATH="$STUB/verify-bin:$PATH" KUBECONFIG='' GITHUB_OUTPUT='' "$tool" verify "$candidate" "$evidence/$shard" >/dev/null 2>&1 || true
    mv "$evidence/$shard/base-after.json" "$evidence/$shard/base-before.json"
    echo '{"passed": true}' >"$evidence/$shard/suite.json"
  done
  echo "$1" >"$evidence/4/suite.json"
  PATH="$STUB/verify-bin:$PATH" KUBECONFIG='' GITHUB_OUTPUT="$evidence/output" lanes "$tool" verify "$candidate" "$evidence"
}
digest_written() { [[ $(cat "$STUB/verify/output" 2>/dev/null | grep -cx "tested_digest=$candidate") == "$1" ]]; }
check "verify passes two passed lanes" verify_lanes '{"passed": true}'
check "and writes the digest once" digest_written 1
check "verify refuses when one lane failed" says 'did not pass' verify_lanes '{"passed": false}'
check "and writes no digest" digest_written 0

# A rerun of failed jobs can reuse a build artifact. A dispatch checks the
# current image. Replace the base only after both browser suites start.
mkdir "$STUB/recheck-bin"
cat >"$STUB/recheck-bin/kubectl" <<'EOF'
#!/usr/bin/env bash
[[ $KUBECONFIG == /dev/null && " $* " == *" get deployment frontend-webv3 "* ]] || exit 1
echo read >>"$STUB/reads"
if [[ -n ${AFTER_POLL:-} && -f $STUB/polled ]]; then
  if [[ $AFTER_POLL == unreadable ]]; then echo "deployment read failed" >&2; exit 1; fi
  candidate=$AFTER_POLL
fi
if [[ -f $STUB/running.3 && -f $STUB/running.4 ]]; then candidate=$REPLACE_WITH; fi
exec "$STUB/verify-bin/kubectl" "$@"
EOF
cat >"$STUB/recheck-bin/sleep" <<'EOF'
#!/usr/bin/env bash
# Let the suite fail after the monitor's first read and before its next poll.
if [[ -n ${AFTER_POLL:-} ]]; then touch "$STUB/polled"; exec /bin/sleep 30; fi
exec /bin/sleep 0.05
EOF
chmod +x "$STUB/recheck-bin"/*
recheck() {
  rm -f "$STUB"/{running,stopped}.*
  PATH="$STUB/recheck-bin:$PATH" runs 2 lanes MODE="$1" CANDIDATE="$candidate" KUBECONFIG=/dev/null \
    "$tool" test "$STUB/lanes"
}
check "a recheck can finish on an unchanged base" recheck reuse
touch "$STUB/fail-4"
check "a failing lane fails a recheck" says 'The suite exited 1' recheck reuse
failed_recheck() {
  local out
  rm -f "$STUB/polled" "$STUB/single/4/suite.json"
  if out=$(PATH="$STUB/recheck-bin:$PATH" runs 1 "${gate[@]}" MODE=reuse CANDIDATE="$candidate" KUBECONFIG=/dev/null \
    candidate="${2:-$candidate}" AFTER_POLL="$1" GATE_SHARD=4/4 "$tool" test "$STUB/single/4" 2>&1); then return 1; fi
  echo "$out"
  [[ $out == *"The suite exited 1."* ]] &&
    jq -e '.exitCode == 1 and .passed == false' "$STUB/single/4/suite.json" || return 1
  case $1 in
    "$candidate") [[ $out != *"superseded"* ]] ;;
    unreadable) [[ $out == *"deployment read failed"* && $out != *"superseded"* ]] ;;
    *) [[ $out == *"was superseded"*"$1"* && $(grep -c 'was superseded' <<<"$out") == 1 ]] ;;
  esac
}
check "a failed read cannot confirm a replacement" failed_recheck unreadable
replacement=sha256:$(printf '%064d' 2)
check "a failed recheck reports a replacement between polls" failed_recheck "$replacement"

# After the monitor sees the replacement, let the suite fail before the monitor exits.
cat >"$STUB/pause-exit" <<'EOF'
unset BASH_ENV
set -T
trap 'if [[ $BASHPID != $$ && $BASH_COMMAND == "exit 1" ]]; then
  trap - DEBUG
  touch "$STUB/paused" "$STUB/polled"
  /bin/sleep 5
fi' DEBUG
EOF
BASH_ENV="$STUB/pause-exit" check "a failed recheck reports the same replacement once" \
  failed_recheck "$replacement" "$replacement"
check "the monitor paused before exiting" test -f "$STUB/paused"
check "a later failure on an unchanged base reports no replacement" failed_recheck "$candidate"
rm "$STUB/fail-4"
for mode in build reuse; do
  attempt=1
  if [[ $mode == build ]]; then attempt=2; fi
  ATTEMPT=$attempt REPLACE_WITH=sha256:$(printf '%064d' 2) check "$mode recheck reports supersession" \
    says "was superseded" recheck "$mode"
  check "$mode recheck stops both browser suites" test -f "$STUB/stopped.3" -a -f "$STUB/stopped.4"
done

# Signal just the lane shell while its suite and monitor are both running.
rm -f "$STUB"/{running,stopped}.* "$STUB/reads" "$STUB/single/3/playwright/results.json"
echo 1 >"$STUB/expected-runs"
single_lane=("${gate[@]}" PATH="$STUB/recheck-bin:$PATH" GATE_SHARD=3/4 MODE=reuse CANDIDATE="$candidate"
  KUBECONFIG=/dev/null REPLACE_WITH=sha256:$(printf '%064d' 2) "$tool" test "$STUB/single/3")
"${single_lane[@]}" >"$STUB/interrupted.log" 2>&1 &
lane_pid=$!
for _ in {1..100}; do
  [[ -f $STUB/running.3 && -s $STUB/reads ]] && break
  /bin/sleep 0.02
done
[[ -f $STUB/running.3 && -s $STUB/reads ]] || { cat "$STUB/interrupted.log"; exit 1; }
kill -TERM "$lane_pid"
status=0
wait "$lane_pid" || status=$?
check "the interrupted lane keeps its TERM status" test "$status" = 143
check "the interrupted lane waits for the browser suite to stop" test -f "$STUB/stopped.3"
reads=$(wc -l <"$STUB/reads")
touch "$STUB/running.4" # A leaked monitor will see a replacement on its next read and exit.
/bin/sleep 0.3
check "the interrupted lane stops polling" test "$(wc -l <"$STUB/reads")" = "$reads"
[[ -f $STUB/stopped.3 ]] || /bin/sleep 3 # Let a surviving suite finish its write before cleanup.
check "the interrupted suite leaves no results" test ! -e "$STUB/single/3/playwright/results.json"

# Interrupt the lane at the first command after it starts its background monitor.
cat >"$STUB/interrupt-startup" <<'EOF'
unset BASH_ENV
set -T
trap 'if [[ $BASHPID == $$ && -n ${!:-} ]]; then
  trap - DEBUG
  echo "$!" >"$STUB/monitor"
  kill -TERM "$BASHPID"
fi' DEBUG
EOF
rm "$STUB/running.4"
status=0
BASH_ENV="$STUB/interrupt-startup" "${single_lane[@]}" >"$STUB/startup.log" 2>&1 || status=$?
check "TERM during startup interrupts the lane" test "$status" = 143
[[ -s $STUB/monitor ]] || { cat "$STUB/startup.log"; exit 1; }
if kill -0 "$(<"$STUB/monitor")" 2>/dev/null; then
  touch "$STUB/running.4" # Let the leaked monitor see a replacement and exit.
  echo "FAIL: the monitor survived TERM during startup"
  failures=$((failures + 1))
fi

# deploy and down switch to each lane's branch, webv3-gate-<shard>-<run>-<attempt>, before running dev.
mkdir -p "$STUB/deploy-bin"
cp "$root/scripts/ops/testdata/webv3-release-gate/kubectl" "$STUB/deploy-bin/kubectl"
cat >"$STUB/deploy-bin/dev" <<'EOF'
#!/usr/bin/env bash
set -eu
branch=$(git branch --show-current)
[[ $branch == "webv3-gate-${GATE_SHARD%/*}-7-$GITHUB_RUN_ATTEMPT" ]] || exit 6
case "$*" in
  up*) touch "$STUB/dev-up"; echo up >>"$STUB/dev-up-calls"
    if [[ -n ${OVERLAP:-} ]]; then
      touch "$STUB/$branch"
      for _ in {1..100}; do
        [[ -f $STUB/webv3-gate-3-7-1 && -f $STUB/webv3-gate-4-7-1 ]] && break
        /bin/sleep 0.02
      done
      [[ -f $STUB/webv3-gate-4-7-1 && -f $STUB/webv3-gate-3-7-1 ]] || exit 8
      [[ -z $(git status --porcelain) && $(git rev-parse HEAD) == "$revision" ]] || exit 9
      [[ $branch != webv3-gate-3-7-1 ]] || exit 7
      /bin/sleep 0.1
    fi
    ;;
  down*) echo "$branch" >>"$STUB/dev-down-calls" ;;
  *next.tadoku.lab*) echo https://r1.next.tadoku.lab/ ;;
  url*) echo https://r1.tadoku.lab/ ;;
esac
EOF
cat >"$STUB/deploy-bin/curl" <<'EOF'
#!/usr/bin/env bash
case ${!#} in
  https://ghcr.io/token*) echo '{"token":"anonymous"}'; exit ;;
  https://ghcr.io/v2/tadoku/tadoku/frontend-webv3/manifests/latest)
    if [[ -e $STUB/waited ]]; then LATEST=${NEXT_LATEST:-$LATEST}; fi
    cat "$STUB/$LATEST"
    exit "${REGISTRY_STATUS:-0}" ;;
esac
printf 'x-dev-backend: frontend-webv3.tdk-dev-frontend-webv3.svc.cluster.local\r\nx-dev-selected: r1\r\n'
EOF
# Give the gate real branches without switching the developer's checkout.
env -u GIT_DIR -u GIT_WORK_TREE git init -q "$STUB/repo"
export GIT_DIR="$STUB/repo/.git" GIT_WORK_TREE="$STUB/repo"
echo tracked >"$STUB/repo/file"
git add "$STUB/repo/file"
git -c user.name=gate -c user.email=gate@example.com commit -qm fixture
revision=$(git rev-parse HEAD)
export revision
cat >"$STUB/deploy-bin/git" <<EOF
#!/usr/bin/env bash
if [[ \$1 == switch ]]; then echo "\$4" >>"$STUB/switched"; fi
exec "$real_git" "\$@"
EOF
cat >"$STUB/deploy-bin/sleep" <<'EOF'
#!/usr/bin/env bash
if [[ -e $STUB/waited ]]; then echo "$candidate" >"$STUB/settles-on"; fi
touch "$STUB/waited"
EOF
chmod +x "$STUB/deploy-bin"/*
cluster() {
  rm -f "$STUB/dev-up" "$STUB/dev-up-calls" "$STUB/switched" "$STUB/dev-down-calls" "$STUB/waited"
  echo "${base_digest:-$candidate}" >"$STUB/settles-on"
  PATH="$STUB/deploy-bin:$PATH" KUBECONFIG='' GATE_BASE_WAIT_SECONDS=5 lanes "$tool" "$@"
}
branches() { diff -u <(printf 'webv3-gate-3-7-1\nwebv3-gate-4-7-1\n') "$1"; }
check "deploy starts both lanes" prints "The development base runs $candidate" cluster deploy "$candidate" "$STUB/deploy"
check "one dev up for each lane" test "$(wc -l <"$STUB/dev-up-calls")" = 2
check "on each lane's branch" branches "$STUB/switched"
check "with each lane's route" test -s "$STUB/deploy/3/route.env" -a -s "$STUB/deploy/4/route.env"
for shard in 3 4; do
  check "lane $shard recorded the settled candidate" jq -e --arg c "$candidate" '.settled and .digest == $c' "$STUB/deploy/$shard/base-before.json"
done
partial_deploy() {
  local code=0
  OVERLAP=1 cluster deploy "$candidate" "$STUB/partial" || code=$?
  [[ $code == 7 ]]
}
check "both deployments start and one fails" partial_deploy
check "the other route is ready before cleanup" test -s "$STUB/partial/4/route.env"
check "down tears down both lanes" cluster down "$STUB/deploy"
check "on each lane's branch" branches "$STUB/dev-down-calls"

# The base lags for two polls, so latest can change before the base catches up.
echo '{"schemaVersion":2,"manifests":[]}' >"$STUB/base"
echo '{"schemaVersion":2,"manifests":[],"annotations":{}}' >"$STUB/current"
base_digest="sha256:$(sha256sum "$STUB/base" | cut -d' ' -f1)"
candidate="sha256:$(sha256sum "$STUB/current" | cut -d' ' -f1)"
export LATEST=base GATE_TAG_WAIT_SECONDS=0
retry() { ATTEMPT=2 cluster deploy "$candidate" "$STUB/retry"; }
check "a retry stops when latest has replaced its candidate on the base" says "superseded" retry
check "the obsolete retry never starts the second lane" test "$(wc -l <"$STUB/dev-up-calls")" = 1
ATTEMPT=2 check "cleanup after supersession" cluster down "$STUB/retry"
check "cleanup targets both retry branches" diff -u <(printf 'webv3-gate-3-7-2\nwebv3-gate-4-7-2\n') "$STUB/dev-down-calls"
LATEST=current check "a retry waits for the base to catch up to latest" prints "Waiting for the development base" retry
NEXT_LATEST=current check "a stale first read of latest does not stop a current retry" prints "The development base runs $candidate" retry
REGISTRY_STATUS=1 check "a failed registry read cannot supersede a retry" prints "Waiting for the development base" retry
GATE_TAG_WAIT_SECONDS=120 check "a retry allows time for latest to propagate" prints "Waiting for the development base" retry
check "a first attempt waits out a stale tag" prints "Waiting for the development base" cluster deploy "$candidate" "$STUB/first"

if ((failures)); then
  echo "$failures webv3-release-gate lane checks failed" >&2
  exit 1
fi
echo "webv3-release-gate lanes: all checks passed"
