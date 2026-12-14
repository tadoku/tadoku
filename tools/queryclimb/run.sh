#!/usr/bin/env bash
set -euo pipefail
QUERY_CLIMB_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$QUERY_CLIMB_ROOT"
exec 9>/tmp/tadoku-query-climb.lock
flock 9
bazel build --repo_contents_cache=/cache/.scratch/query-climb/bazel-repos //tools/queryclimb
QUERY_CLIMB_BIN="$(bazel info --repo_contents_cache=/cache/.scratch/query-climb/bazel-repos bazel-bin 2>/dev/null)"
bazel shutdown
flock -u 9
exec 9>&-
QUERY_CLIMB=("$QUERY_CLIMB_BIN"/tools/queryclimb/queryclimb_/queryclimb --root "$QUERY_CLIMB_ROOT" "$@")
# On a homelab Fleet machine the measurement claims the whole machine, so no
# build or test runs beside it; Fleet drains the machine first. The claim
# starts after the build above, which would otherwise wait behind it.
if command -v fleet >/dev/null; then
  exec fleet lock run --exclusive --key queryclimb --max 6h -- "${QUERY_CLIMB[@]}"
fi
exec "${QUERY_CLIMB[@]}"
