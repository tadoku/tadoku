# shellcheck shell=bash
# Sourced by webv3-release-gate.sh for the first deployment and every test run.
if [[ $1 == deploy ]]; then
  # dev-cli reads the branch for both up and url. Give each lane its own
  # HEAD and index, keeping one checkout (and one warm Bazel server).
  views=$(mktemp -d)
  trap 'rm -rf "$views"' EXIT
  GIT_WORK_TREE=$(git rev-parse --show-toplevel)
  export GIT_WORK_TREE
  for shard in "${shards[@]}"; do
    git switch -q -C "webv3-gate-${shard%/*}-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
    view=$views/${shard%/*}
    mkdir -p "$view" "$dir/${shard%/*}"
    git rev-parse --path-format=absolute --git-common-dir >"$view/commondir"
    cp "$(git rev-parse --git-path HEAD)" "$view/HEAD"
    GIT_DIR=$view git read-tree HEAD
  done
else
  force_failure
fi

pids=()
for shard in "${shards[@]}"; do
  (
    if [[ $1 == deploy ]]; then export GIT_DIR="$views/${shard%/*}"; fi
    GATE_LANES=1 GATE_SHARD=$shard GATE_FORCE_FAILURE=false "$self" "${@:1:$#-1}" "$dir/${shard%/*}" 2>&1 |
      sed -u "/^::/!s|^|[$shard] |"
  ) &
  pids+=("$!")
done
# Let every dev up finish before teardown, even if its sibling failed.
for pid in "${pids[@]}"; do wait "$pid" || status=$?; done
