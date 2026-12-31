# shellcheck shell=bash
# Exercise the CI step with the lane test's dev and cluster stand-ins.
cat >"$STUB/deploy-bin/gh" <<'GH'
#!/usr/bin/env bash
set -eu
case "$*" in
  "api repos/tadoku/tadoku/actions/runs/7/attempts/$GITHUB_RUN_ATTEMPT/jobs")
    if [[ ! -f $STUB/polled ]]; then
      touch "$STUB/polled"
      echo '{"jobs":[{"name":"webv3 / publish","status":"in_progress"}]}'
    else
      if [[ -n ${WAIT_FOR_NOTICE:-} ]]; then
        for _ in {1..100}; do [[ -s $STUB/dev-up-calls && -e $STUB/browser ]] && break; /bin/sleep 0.02; done
        [[ -s $STUB/dev-up-calls && -e $STUB/browser ]] || exit 1
      fi
      touch "$STUB/completed"
      printf '{"jobs":[{"name":"webv3 / publish","status":"completed","conclusion":"%s"}]}\n' "$CONCLUSION"
    fi ;;
  "run download 7 --repo tadoku/tadoku --name webv3-candidate --dir "*)
    touch "$STUB/downloaded"
    [[ -f $STUB/completed ]] || exit 3
    mkdir -p "${!#}"
    jq -n --arg mode "$PUBLICATION" --arg digest "$DIGEST" '{mode:$mode,digest:$digest}' >"${!#}/candidate.json" ;;
  *) echo "unexpected gh call: $*" >&2; exit 2 ;;
esac
GH
cat >"$STUB/deploy-bin/node" <<'NODE'
#!/usr/bin/env bash
echo "$1 $MODE $CANDIDATE $GATE_SHARD $GITHUB_RUN_ATTEMPT" >"$STUB/notice"
NODE
cat >"$STUB/deploy-bin/pnpm" <<'PNPM'
#!/usr/bin/env bash
[[ -z ${GH_TOKEN:-} && -z ${KUBECONFIG:-} ]] || exit 3
case "$*" in
  install*) if [[ -n ${FAIL_DEPLOY:-} ]]; then
      touch "$STUB/installing"
      /bin/sleep 1
      touch "$STUB/finished-install"
    fi ;;
  *"playwright install"*) touch "$STUB/browser" ;;
esac
PNPM
chmod +x "$STUB/deploy-bin"/{gh,node,pnpm}
prepare() {
  rm -f "$STUB"/{polled,completed,downloaded,notice,browser,dev-up-calls}
  : >"$STUB/env"
  PATH="$STUB/deploy-bin:$PATH" KUBECONFIG='' GITHUB_REPOSITORY=tadoku/tadoku GH_TOKEN=stub \
    RUNNER_TEMP="$STUB" GITHUB_ENV="$STUB/env" EVIDENCE="$STUB/prepare" \
    PUBLICATION=$1 CONCLUSION=$2 DIGEST=${3-$candidate} lanes "$root/scripts/webv3-release-gate-prepare.sh"
}
FAIL_DEPLOY=1 check "deploy failure reaches the gate" says 'Gate deployment failed (7)' prepare build success
check "failed deployment stops browser setup" test ! -e "$STUB/finished-install"
# Publish waits for setup to start. dev up cannot finish until the notifier runs.
WAIT_FOR_NOTICE=1 check "notify while dev up is running" prepare build success
check "the notifier receives the job shard and candidate" grep -qx "frontend/scripts/notify-webv3-image.mjs build $candidate 2/2 1" "$STUB/notice"
check "handoff succeeds without a digest" prepare handoff success ''
check "handoff tells the workflow to skip testing" grep -qx MODE=handoff "$STUB/env"
check "handoff sends no notice" test ! -f "$STUB/notice"
for conclusion in failure cancelled; do
  check "$conclusion blocks the gate" says "publish: $conclusion" prepare build "$conclusion"
  check "no stale artifact after $conclusion" test ! -f "$STUB/downloaded"
  check "both deployments finished before cleanup" test "$(wc -l <"$STUB/dev-up-calls")" = 2
done
check "reject malformed candidate" says 'not an image digest' prepare reuse success bad
ATTEMPT=2 check "a retry reads the reused job and run artifact" prepare build success
check "a retry exports the published digest" grep -qx "CANDIDATE=$candidate" "$STUB/env"
check "a retry exports the original mode" grep -qx MODE=build "$STUB/env"
check "browser setup finished" test -f "$STUB/browser"
