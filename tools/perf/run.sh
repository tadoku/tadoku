#!/usr/bin/env bash
set -euo pipefail
here="$(dirname "${BASH_SOURCE[0]}")"
# The sql suite times queries on this machine, so on a Fleet machine a run that includes it first claims the whole
# machine, build included; the lab suites measure in the cluster and need no claim.
if [[ " $* " == *" sql "* && -z "${FLEET_LEASE_ID:-}" ]] && command -v fleet >/dev/null; then
  exec fleet lock run --exclusive --key perf-sql --max 6h -- "$here/run.sh" "$@"
fi
exec node "$here/perf.mjs" "$@"
