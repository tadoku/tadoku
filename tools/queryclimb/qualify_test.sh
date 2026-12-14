#!/usr/bin/env bash
# Test for tools/queryclimb/qualify.sh against the stand-in python3 in testdata/qualify/bin.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tool=$root/tools/queryclimb/qualify.sh
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/tools/queryclimb/testdata/qualify/bin:$PATH"
# The checkout's bazel-out points at Bazel's output base outside it, as Bazel's convenience symlink does.
mkdir -p "$STUB/frozen" "$STUB/repo/.git" "$STUB/checkout" "$STUB/output-base/bin"
ln -s "$STUB/output-base" "$STUB/checkout/bazel-out"
for bin in "$STUB/frozen/queryclimb" "$STUB/checkout/queryclimb" "$STUB/output-base/bin/queryclimb"; do
  printf '#!/bin/sh\n' >"$bin" && chmod +x "$bin"
done

failures=0
check() {
  local name=$1
  shift
  if ! "$@" >>"${TEST_LOG:-/dev/null}" 2>&1; then
    echo "FAIL: $name"
    failures=$((failures + 1))
  fi
}
qualify() {
  rm -f "$STUB/calls"
  "$tool" --binary "${BIN:-$STUB/frozen/queryclimb}" --root "$STUB/checkout" --evidence "${EVIDENCE:-$STUB/evidence-$RANDOM}" \
    --template qc_template --cases "$STUB/cases.json" --source-db qc_source --candidate-db qc_candidate \
    --single-case "$STUB/single.json" --source-oracle "$STUB/oracle.json"
}
refuses() {
  local "$@"
  ! qualify && [[ ! -f $STUB/calls ]]
}
eight_in_order() {
  local evidence=$STUB/evidence-order b=$STUB/frozen/queryclimb r=$STUB/checkout
  EVIDENCE=$evidence qualify && diff - "$STUB/calls" <<EXPECTED
qualification_journey.py $b $evidence/qualification
baseline_buffer_journey.py $b $evidence/baseline_buffer
aa_calibration_journey.py $b $evidence/aa_calibration
aa_page_journey.py $b $r $evidence/aa_page qc_source qc_candidate $STUB/single.json $STUB/oracle.json
isolation_journey.py $b $r $evidence/isolation qc_template
page_journey.py $b $r $evidence/page qc_template $STUB/cases.json
aa_live_journey.py $b $r $evidence/aa_live qc_template $STUB/cases.json
migration_journey.py $b $r $evidence/migration qc_template
EXPECTED
}
stops_at_failure() {
  echo aa_page_journey.py >"$STUB/fail"
  ! qualify && [[ $(wc -l <"$STUB/calls") == 4 ]]
  local status=$?
  rm "$STUB/fail"
  return "$status"
}

check "--help lists the journeys" bash -c '"$0" --help | grep -q aa_page' "$tool"
check "runs the eight journeys in order, each in its own evidence directory" eight_in_order
check "stops at the first failing journey" stops_at_failure
check "an existing evidence directory is refused" refuses EVIDENCE="$STUB/frozen"
check "an evidence directory inside Git is refused" refuses EVIDENCE="$STUB/repo/evidence"
check "a binary inside the measured checkout is refused" refuses BIN="$STUB/checkout/queryclimb"
check "a binary in the checkout's Bazel output is refused" refuses BIN="$STUB/output-base/bin/queryclimb"
check "a missing argument is refused" bash -c '! "$0" --binary /bin/true --evidence "$STUB/missing"' "$tool"
[[ $failures -eq 0 ]] && echo "qualify: all cases pass"
exit "$failures"
