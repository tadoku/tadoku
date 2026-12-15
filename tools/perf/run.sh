#!/usr/bin/env bash
set -euo pipefail
here="$(dirname "${BASH_SOURCE[0]}")"

# Every perf.mjs option takes a value, so the argument after one is never a suite.
sql='' value=''
for arg in "$@"; do
  if [[ -n "$value" ]]; then value=''; continue; fi
  case "$arg" in
    -- | --*=*) ;;
    --*) value=1 ;;
    sql) sql=1 ;;
  esac
done

# The sql suite times queries on this machine, so on a Fleet machine a run that includes it first claims the whole
# machine, build included; the lab suites measure in the cluster and need no claim.
claim=()
if [[ -n "$sql" ]] && command -v fleet >/dev/null; then
  if [[ -z "${FLEET_LEASE_ID:-}" ]]; then
    claim=(fleet lock run --exclusive --key perf-sql --max 6h --)
  else
    echo "run.sh: using the Fleet lease already held; sql timings need it to be exclusive" >&2
  fi
fi
exec ${claim[@]+"${claim[@]}"} node "$here/perf.mjs" "$@"
