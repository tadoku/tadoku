#!/usr/bin/env bash
# Usage: tlc_test.sh <java> <tla2tools.jar> <Spec.tla> <Spec.cfg> [known-violation <Invariant>]
# Copies the model into a writable directory and runs TLC there, passing TLC's
# exit status through: 0 when every check holds, non-zero on any violation.
# With known-violation it passes only when TLC reports that <Invariant> is violated.
# TLC uses two worker threads, a 512 MiB heap and a private temporary directory.
set -euo pipefail

java="$PWD/$1"
jar="$PWD/$2"
spec="$3"
config="$4"
known=${5:-}
violated=${6:-}
work="$TEST_TMPDIR/model"

mkdir -p "$work"
cp "$spec" "$config" "$work/"
cd "$work"

tlc() {
  "$java" -XX:+UseParallelGC -XX:ParallelGCThreads=2 -Xmx512m -Djava.io.tmpdir="$TEST_TMPDIR" \
    -cp "$jar" tlc2.TLC \
    -workers 2 -fp 0 -seed 0 -cleanup -metadir "$TEST_TMPDIR/states" \
    -config "$(basename "$config")" "$(basename "$spec")"
}

[[ $known == known-violation ]] || { tlc; exit; }
status=0
tlc >"$TEST_TMPDIR/tlc.log" 2>&1 || status=$?
cat "$TEST_TMPDIR/tlc.log"
if ((status == 12)) && grep -qxF "Error: Invariant $violated is violated." "$TEST_TMPDIR/tlc.log"; then
  echo "TLC reports the known violation of $violated."
  exit 0
fi
if ((status == 0)); then
  echo "TLC found no violation of $violated. For a known violation the fix landed: move $violated into the CI"
  echo "configuration and drop violation. For a mutant the model no longer catches the planted bug."
else
  echo "TLC failed (exit $status) without reporting that $violated is violated."
fi
exit 1
