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
seed() { "$SEED_ROOT/scripts/dev/seed-db.sh"; }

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

check "seed" seed
check "the seed recorded its port-forward while it ran" test -s "$STUB/pid-during-run"
check "the seed stopped its port-forward" stopped "$(cat "$STUB/pid-during-run")"
check "the seed removed the PID file" test ! -e "$pidfile"
leftover kubectl --context homelab-talos-dev -n tdk-dev-data port-forward --address 127.0.0.1 pod/tadoku-dev-db-0 :5432
stale=${pids[-1]}
check "seed after a SIGKILL" seed
check "the stale port-forward was stopped" stopped "$stale"
leftover sleep 30
other=${pids[-1]}
check "seed with a reused PID" seed
check "a process that is not the port-forward is left alone" alive "$other"
check "the stale PID file is removed" test ! -e "$pidfile"
leftover kubectl --context homelab-talos-dev -n tdk-dev-data port-forward --address 127.0.0.1 pod/other :5433
other=${pids[-1]}
check "seed with a different port-forward" seed
check "a port-forward with another command line is left alone" alive "$other"

lockfile=$SEED_ROOT/.dev/local/seed.lock
leftover kubectl --context homelab-talos-dev -n tdk-dev-data port-forward --address 127.0.0.1 pod/tadoku-dev-db-0 :5432
forward=${pids[-1]}
bash -c 'exec -a "$0" sleep 30' "$SEED_ROOT/scripts/dev/seed-db.sh" &
running=$!
pids+=("$running")
echo "$running" >"$lockfile"
refused() { local out; ! out=$(seed 2>&1) && [[ $out == *"another seed"* ]]; }
check "a second seed while one runs in this worktree refuses" refused
check "the running seed's port-forward is left alone" alive "$forward"
kill "$running"
wait "$running" 2>/dev/null || true
check "seed after the running seed was killed" seed
check "the killed seed's port-forward was stopped" stopped "$forward"
check "the seed released its lock" test ! -e "$lockfile"

[[ $failures -eq 0 ]] && echo "seed-db: all cases pass"
exit "$failures"
