# shellcheck shell=bash
# Exercise handoff with the test runner and kubectl stand-in from webv3-release-gate_test.sh.
echo '2026-12-27T11:30:41Z' >"$STUB/handoff/suite-start"
echo '{"passed":true}' >"$STUB/handoff/suite.json"
check "a passing suite still requests teardown" prints true handoff
check "a passing suite never requests logs" test ! -e "$STUB/log-request"
echo '{"passed":false}' >"$STUB/handoff/suite.json"
clean_handoff() {
  local output
  output=$(handoff 2>&1) && [[ $output == *true* && $output != *private* ]] &&
    ! grep -rFq 'private' "$STUB/handoff"
}
check "failed suite publishes no other log fields or stderr" clean_handoff
check "only the branch API request timestamp and latency survive" jq -e \
  '. == [{"time":"2026-12-27T11:30:43.001Z","latency_ns":2100000000}]' "$STUB/handoff/api-timings.json"
check "base timings distinguish slow renders and upstream calls" jq -e \
  '. == [{"time":"2026-12-27T11:30:43.002Z","event":"slow_request","latency_ns":4200000000},
         {"time":"2026-12-27T11:30:43.003Z","event":"slow_upstream","latency_ns":1400000000}]' \
  "$STUB/handoff/webv3-timings.json"
touch "$STUB/no-timings"
check "teardown with no slow requests" clean_handoff
check "no matching timings yield an empty list" jq -e '. == []' "$STUB/handoff/webv3-timings.json"
rm "$STUB/no-timings"
rm "$STUB/handoff/suite.json"
touch "$STUB/deny-logs"
check "a missing report and unavailable logs still allow teardown" clean_handoff
check "unavailable timings are distinct from no slow requests" jq -e '. == null' "$STUB/handoff/webv3-timings.json"
rm "$STUB/deny-logs" "$STUB/handoff/suite-start"
