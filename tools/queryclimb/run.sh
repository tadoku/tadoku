#!/usr/bin/env bash
set -euo pipefail
QUERY_CLIMB_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$QUERY_CLIMB_ROOT"
# Take Bazel's Fleet slots before the host lock. Bazel would otherwise queue for them while holding the lock, and a
# whole-machine claim that wants the lock would never end. BAZEL_SLOTS_LEASED tells the T3 Bazel wrapper they are taken.
if [[ -z "${BAZEL_SLOTS_LEASED:-}" ]] && command -v fleet >/dev/null; then
  BAZEL_SLOTS_LEASED=1 exec fleet lock run --weight 2 --key queryclimb -- "$QUERY_CLIMB_ROOT/tools/queryclimb/run.sh" "$@"
fi
exec 9>/tmp/tadoku-query-climb.lock
flock 9
bazel build --repo_contents_cache=/cache/.scratch/query-climb/bazel-repos //tools/queryclimb
QUERY_CLIMB_BIN="$(bazel info --repo_contents_cache=/cache/.scratch/query-climb/bazel-repos bazel-bin 2>/dev/null)"
bazel shutdown
flock -u 9
exec 9>&-
exec "$QUERY_CLIMB_BIN"/tools/queryclimb/queryclimb_/queryclimb --root "$QUERY_CLIMB_ROOT" "$@"
