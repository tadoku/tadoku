#!/usr/bin/env bash
# CI only. A publish failure must not let teardown race either lane's dev up.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
mkdir -p "$EVIDENCE"

wait_for_publish() {
  unset KUBECONFIG
  local run="repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" result dir
  # A full rerun replaces the artifact. A failed-jobs rerun lists the original
  # publish in this attempt and keeps its artifact on the run.
  while :; do
    result=$(gh api "$run/attempts/$GITHUB_RUN_ATTEMPT/jobs" |
      jq -r '.jobs[] | select(.name == "webv3 / publish" and .status == "completed") | .conclusion')
    [[ -z $result ]] || break
    sleep 5
  done
  [[ $result == success ]] || { echo "::error::webv3 / publish: $result"; exit 1; }

  dir=$(mktemp -d "$RUNNER_TEMP/webv3-candidate.XXXXXX")
  gh run download "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY" --name webv3-candidate --dir "$dir"
  MODE=$(jq -er '.mode' "$dir/candidate.json")
  case "$MODE" in
    handoff) echo MODE=handoff >>"$GITHUB_ENV"; return ;;
    build | reuse) ;;
    *) echo "::error::Invalid publication mode"; exit 1 ;;
  esac
  CANDIDATE=$(jq -er '.digest' "$dir/candidate.json")
  [[ $CANDIDATE =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "::error::Candidate is not an image digest"; exit 1; }
  printf 'MODE=%s\nCANDIDATE=%s\n' "$MODE" "$CANDIDATE" >>"$GITHUB_ENV"
  export MODE CANDIDATE
  timeout 120 node frontend/scripts/notify-webv3-image.mjs &>"$EVIDENCE/notice.log" &
}

wait_for_publish &
publish=$!
unset GH_TOKEN
set -m  # Isolate pnpm and its children.
(
  unset KUBECONFIG
  cd frontend
  pnpm install --frozen-lockfile --filter frontend --filter webv3...
  pnpm --filter paper-ui build:no-dts
  pnpm --filter webv3 exec playwright install chromium webkit
) &
setup=$!
set +m

status=0
if scripts/webv3-release-gate.sh deploy "$EVIDENCE"; then
  wait "$setup" || { status=$?; echo "::error::Browser setup failed ($status)"; }
else
  status=$?
  echo "::error::Gate deployment failed ($status)"
  kill -KILL -- "-$setup" 2>/dev/null || true
  wait "$setup" || true
fi
wait "$publish"
# A handoff has no candidate to test. Cleanup runs even for a partial deployment.
if grep -qx MODE=handoff "$GITHUB_ENV"; then exit 0; fi
exit "$status"
