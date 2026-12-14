#!/usr/bin/env bash
# Test for the port-forward PID file of scripts/dev/seed-db.sh. It runs a copy of the seed in a temporary tree;
# kubectl and bazel are stand-ins in testdata/seed-db/bin.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
STUB=$(mktemp -d)
SEED_ROOT=$STUB/repo
pids=()
trap 'kill "${pids[@]}" 2>/dev/null || true; rm -rf "$STUB"' EXIT
stubs=$root/scripts/dev/testdata/seed-db/bin
export STUB SEED_ROOT PATH="$stubs:$PATH"
mkdir -p "$SEED_ROOT/scripts/dev/seed" "$SEED_ROOT/.dev/local"
cp "$root/scripts/dev/seed-db.sh" "$SEED_ROOT/scripts/dev/"
touch "$SEED_ROOT/scripts/dev/seed/immersion.sql" "$SEED_ROOT/scripts/dev/seed/content.sql"
pidfile=$SEED_ROOT/.dev/local/seed-port-forward.pid
seed() { "$SEED_ROOT/scripts/dev/seed-db.sh" --execute; }

failures=0
check() {
  local name=$1
  shift
  if ! "$@" >>"${TEST_LOG:-/dev/null}" 2>&1; then
    echo "FAIL: $name"
    failures=$((failures + 1))
  fi
}
alive() { kill -0 "$1" 2>/dev/null; }
stopped() { sleep 0.3; ! alive "$1"; }
# leftover <command...> starts a process like a SIGKILLed seed leaves and records it in the PID file.
leftover() {
  "$@" >/dev/null 2>&1 &
  pids+=($!)
  echo $! >"$pidfile"
}

preview() {
  local out
  out=$("$SEED_ROOT/scripts/dev/seed-db.sh") && [[ $out == *"dry run"* ]] && [[ ! -e $STUB/pid-during-run ]] &&
    ! grep -qE 'port-forward|exec' "$STUB/calls"
}
check "without --execute the seed previews and changes nothing" preview
check "seed" seed
check "a namespace outside the Tadoku development namespaces refuses" \
  bash -c '! out=$(TADOKU_DEV_NAMESPACE=kube-system "$0" --execute 2>&1) && [[ $out == *tdk-dev-* ]]' \
  "$SEED_ROOT/scripts/dev/seed-db.sh"
check "the seed recorded its port-forward while it ran" test -s "$STUB/pid-during-run"
check "the seed stopped its port-forward" stopped "$(cat "$STUB/pid-during-run")"
check "the seed removed the PID file" test ! -e "$pidfile"
leftover kubectl --context homelab-talos-prod -n tdk-dev-data port-forward --address 127.0.0.1 pod/tadoku-dev-db-0 :5432
stale=${pids[-1]}
check "seed after a SIGKILL" seed
check "the stale port-forward was stopped" stopped "$stale"
leftover sleep 30
other=${pids[-1]}
check "seed with a reused PID" seed
check "a process that is not the port-forward is left alone" alive "$other"
check "the stale PID file is removed" test ! -e "$pidfile"
leftover kubectl --context homelab-talos-prod -n tdk-dev-data port-forward --address 127.0.0.1 pod/other :5433
other=${pids[-1]}
check "seed with a different port-forward" seed
check "a port-forward with another command line is left alone" alive "$other"

lockfile=$SEED_ROOT/.dev/local/seed.lock
leftover kubectl --context homelab-talos-prod -n tdk-dev-data port-forward --address 127.0.0.1 pod/tadoku-dev-db-0 :5432
forward=${pids[-1]}
# A running seed holds the kernel lock; two seeds racing over the stale PID file cannot both pass it.
bash -c 'exec 8>"$0"; flock 8; exec sleep 30' "$lockfile" &
holder=$!
pids+=("$holder")
for _ in $(seq 50); do ! flock -n "$lockfile" true || { sleep 0.1; continue; }; break; done
refused() { local out; ! out=$(seed 2>&1) && [[ $out == *"another seed"* ]]; }
check "a second seed while one runs in this worktree refuses" refused
check "the running seed's port-forward is left alone" alive "$forward"
kill "$holder"
wait "$holder" 2>/dev/null || true
check "seed after the running seed was killed" seed
check "the killed seed's port-forward was stopped" stopped "$forward"

# make dev-seed writes only for EXECUTE=1 given on its command line, never for one inherited from the shell.
plan() { make -s -C "$root" -n dev-seed "$@" 2>&1; }
check "make dev-seed EXECUTE=1 writes" bash -c '[[ $0 == *--execute* ]]' "$(plan EXECUTE=1)"
check "make dev-seed EXECUTE=0 previews" bash -c '[[ $0 != *--execute* ]]' "$(plan EXECUTE=0)"
check "make dev-seed EXECUTE=false previews" bash -c '[[ $0 != *--execute* ]]' "$(plan EXECUTE=false)"
check "an exported EXECUTE does not make dev-seed write" bash -c '[[ $0 != *--execute* ]]' "$(EXECUTE=1 plan)"

[[ $failures -eq 0 ]] && echo "seed-db: all cases pass"
exit "$failures"
