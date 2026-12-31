#!/usr/bin/env bash
# One gate job. The workflow's deploy step bounds setup, publication and the base wait.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
mkdir -p "$EVIDENCE"

# shellcheck source=scripts/webv3-release-gate-checks.sh
. scripts/webv3-release-gate-checks.sh

# GHCR can acknowledge the push before it serves the index by digest.
wait_for_manifest() {
  local deadline=$((SECONDS + ${GATE_TAG_WAIT_SECONDS:-120})) digest attempt=0
  while :; do
    echo "GHCR attempt $((++attempt)) for $CANDIDATE"
    if digest=$(webv3_index "$CANDIDATE" | sha256sum | cut -d' ' -f1) &&
      [[ sha256:$digest == "$CANDIDATE" ]] && ((SECONDS <= deadline)); then
      return 0
    fi
    ((SECONDS < deadline)) || return 1
    sleep 5
  done
}

wait_for_publish() {
  unset KUBECONFIG
  local run="repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" result dir poll attempt
  local deadline=$((SECONDS + 1800))
  # A full rerun replaces the artifact. A failed-jobs rerun lists the original
  # publish in this attempt and keeps its artifact on the run.
  for ((poll = 1; ; poll++)); do
    if result=$(timeout 20 gh api "$run/attempts/$GITHUB_RUN_ATTEMPT/jobs" |
      jq -r '.jobs[] | select(.name == "webv3 / publish" and .status == "completed") | .conclusion') &&
      [[ -n $result ]]; then
      break
    fi
    ((SECONDS < deadline)) || { echo "::error::Timed out waiting for webv3 / publish"; exit 1; }
    # Four shards share the token budget while publish queues for the tag lock.
    if ((poll <= 24)); then sleep 5; else sleep 30; fi
  done
  [[ $result == success ]] || { echo "::error::webv3 / publish: $result"; exit 1; }

  for attempt in 1 2 3 4 5; do
    dir=$(mktemp -d "$RUNNER_TEMP/webv3-candidate.XXXXXX")
    if timeout 15 gh run download "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY" --name webv3-candidate --dir "$dir"; then
      break
    fi
    ((attempt < 5)) || { echo "::error::Could not download webv3-candidate"; exit 1; }
    sleep 5
  done
  MODE=$(jq -er '.mode' "$dir/candidate.json")
  case "$MODE" in
    handoff) echo MODE=handoff >>"$GITHUB_ENV"; return ;;
    build | reuse) ;;
    *) echo "::error::Invalid publication mode"; exit 1 ;;
  esac
  CANDIDATE=$(jq -er '.digest' "$dir/candidate.json")
  [[ $CANDIDATE =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "::error::Candidate is not an image digest"; exit 1; }
  printf 'MODE=%s\nCANDIDATE=%s\n' "$MODE" "$CANDIDATE" >>"$GITHUB_ENV"
  if [[ $MODE == build && $GITHUB_RUN_ATTEMPT == 1 && $GATE_SHARD == 1/* ]]; then
    if ! wait_for_manifest &>"$EVIDENCE/notice.log"; then
      echo "::error::GHCR did not serve $CANDIDATE before the deadline. See notice.log."
      exit 1
    fi
    export MODE CANDIDATE
    timeout 120 node frontend/scripts/notify-webv3-image.mjs &>>"$EVIDENCE/notice.log" &
  fi
}

# Each job has its own process group. Stop unfinished work before the workflow tears down the tenants.
set -m
declare -A jobs
wait_for_publish &
jobs[$!]=Publish
unset GH_TOKEN
(
  unset KUBECONFIG
  cd frontend
  pnpm install --frozen-lockfile --filter frontend --filter webv3...
  pnpm --filter paper-ui build:no-dts
  pnpm --filter webv3 exec playwright install chromium webkit
) &
jobs[$!]="Browser setup"
scripts/webv3-release-gate.sh branch "$EVIDENCE" &
jobs[$!]="Gate deployment"
set +m

stop_jobs() {
  for pid in "${!jobs[@]}"; do
    kill -KILL -- "-$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done
}
trap stop_jobs EXIT
while ((${#jobs[@]})); do
  status=0
  wait -n -p pid "${!jobs[@]}" || status=$?
  name=${jobs[$pid]}
  unset 'jobs[$pid]'
  if ((status)); then echo "::error::$name failed ($status)"; exit "$status"; fi
  if [[ $name == Publish && $(<"$GITHUB_ENV") == MODE=handoff ]]; then exit 0; fi
done
candidate=$(sed -n 's/^CANDIDATE=//p' "$GITHUB_ENV")
scripts/webv3-release-gate.sh await "$candidate" "$EVIDENCE"
