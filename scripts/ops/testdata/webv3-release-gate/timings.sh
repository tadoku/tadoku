# shellcheck shell=bash
# Exercise handoff with the test runner and kubectl stand-in from webv3-release-gate_test.sh.
echo '2026-12-27T11:30:41Z' >"$STUB/handoff/suite-start"
cp "$STUB/deploy/base-before.json" "$STUB/handoff/base-before.json"
echo '{"passed":true}' >"$STUB/handoff/suite.json"
check "a passing suite still requests teardown" prints true handoff
check "a passing suite never requests logs" test ! -e "$STUB/log-request"
check "a passing suite needs no failure snapshot" test ! -e "$STUB/handoff/base-at-failure.json"
echo '{"passed":false}' >"$STUB/handoff/suite.json"
clean_handoff() {
  local output
  output=$(handoff 2>&1) && [[ $output == *true* && $output != *private* ]] &&
    ! grep -rFq 'private' "$STUB/handoff"
}
replacement=sha256:$(printf '%064d' 2)
echo "$replacement" >"$STUB/settles-on"
check "failed suite publishes no other log fields or stderr" clean_handoff
check "the failed lane records the replacement image" jq -e --arg digest "$replacement" \
  '. == {generation: 2, digest: $digest, changed: true}' "$STUB/handoff/base-at-failure.json"
echo "$candidate" >"$STUB/settles-on"
check "only the branch API request timestamp and latency survive" jq -e \
  '. == [{"time":"2026-12-27T11:30:43.001Z","latency_ns":2100000000}]' "$STUB/handoff/api-timings.json"
check "base timings distinguish slow renders and upstream calls" jq -e \
  '. == [{"time":"2026-12-27T11:30:43.002Z","event":"slow_request","latency_ns":4200000000},
         {"time":"2026-12-27T11:30:43.003Z","event":"slow_upstream","latency_ns":1400000000}]' \
  "$STUB/handoff/webv3-timings.json"
touch "$STUB/no-timings"
check "teardown with no slow requests" clean_handoff
check "the same deployment is not a replacement" jq -e '.changed == false' "$STUB/handoff/base-at-failure.json"
check "no matching timings yield an empty list" jq -e '. == []' "$STUB/handoff/webv3-timings.json"
rm "$STUB/no-timings"
rm "$STUB/handoff/suite.json"
touch "$STUB/deny-logs"
echo deployment >"$STUB/fail-read"
check "a missing report and unavailable logs still allow teardown" clean_handoff
check "a failed deployment read is unknown even with valid output" grep -qx null "$STUB/handoff/base-at-failure.json"
check "unavailable timings are distinct from no slow requests" jq -e '. == null' "$STUB/handoff/webv3-timings.json"
rm "$STUB/deny-logs" "$STUB/handoff/suite-start"
