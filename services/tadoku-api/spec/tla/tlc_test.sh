#!/usr/bin/env bash
# Usage: tlc_test.sh <java> <tla2tools.jar> <Spec.tla> <Spec.cfg> [known-violation]
# Copies the model into a writable directory and runs TLC there, passing TLC's
# exit status through: 0 when every check holds, non-zero on any violation.
# With known-violation it passes only when TLC reports a violation (exit 10-14).
# TLC uses two worker threads, a 512 MiB heap and a private temporary directory.
set -euo pipefail

java="$PWD/$1"
jar="$PWD/$2"
spec="$3"
config="$4"
known=${5:-}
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
tlc || status=$?
if ((status >= 10 && status <= 14)); then
  echo "TLC reports the known violation (exit $status)."
  exit 0
fi
if ((status == 0)); then
  echo "TLC found no violation: the fix landed, so move the property into the CI configuration and drop violation."
  exit 1
fi
exit "$status"
