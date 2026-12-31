# shellcheck shell=bash
# Exercise the CI step with the lane test's dev and cluster stand-ins.
cat >"$STUB/deploy-bin/gh" <<'GH'
#!/usr/bin/env bash
set -eu
[[ -z ${KUBECONFIG:-} ]] || exit 4
case "$*" in
  "api repos/tadoku/tadoku/actions/runs/7/attempts/$GITHUB_RUN_ATTEMPT/jobs")
    echo poll >>"$STUB/polls"
    if [[ -n ${FLAKY:-} && ! -f $STUB/polled ]]; then touch "$STUB/polled"; exit 1; fi
    if (($(wc -l <"$STUB/polls") <= ${PENDING:-1})); then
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
    if [[ -n ${NO_ARTIFACT:-} ]]; then exit 1; fi
    if [[ -n ${FLAKY:-} && ! -f $STUB/downloaded ]]; then touch "$STUB/downloaded"; exit 1; fi
    touch "$STUB/downloaded"
    [[ -f $STUB/completed ]] || exit 3
    mkdir -p "${!#}"
    jq -n --arg mode "$PUBLICATION" --arg digest "$DIGEST" '{mode:$mode,digest:$digest}' >"${!#}/candidate.json" ;;
  *) echo "unexpected gh call: $*" >&2; exit 2 ;;
esac
GH
cat >"$STUB/deploy-bin/node" <<'NODE'
#!/usr/bin/env bash
[[ $GATE_SHARD == 1/* && $MODE == build && $GITHUB_RUN_ATTEMPT == 1 && -z ${KUBECONFIG:-} ]] || exit 0
wc -l <"$STUB/reads" >"$STUB/notice-read-count"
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
echo '{}' >"$STUB/kubeconfig"
echo '{"schemaVersion":2,"manifests":[]}' >"$STUB/manifest"
manifest=sha256:$(sha256sum "$STUB/manifest" | cut -d' ' -f1)
prepare() {
  rm -rf "$STUB/prepare"
  rm -f "$STUB"/{polled,polls,sleeps,completed,downloaded,notice,browser,dev-up-calls}
  : >"$STUB/reads"
  : >"$STUB/env"
  echo "$manifest" >"$STUB/settles-on"
  PATH="$STUB/deploy-bin:$PATH" candidate=$manifest KUBECONFIG=$STUB/kubeconfig GITHUB_REPOSITORY=tadoku/tadoku GH_TOKEN=stub \
    RUNNER_TEMP="$STUB" GITHUB_ENV="$STUB/env" EVIDENCE="$STUB/prepare" \
    PUBLICATION=$1 CONCLUSION=$2 DIGEST=${3-$manifest} lanes GATE_SHARD=1/4 timeout 15 "$root/scripts/webv3-release-gate-deploy.sh"
}
# Exercise the workflow's promotion decision with latest at the published digest.
workflow=$root/.github/workflows/build-frontend-webv3.yaml
sed -n '/^      - name: Decide$/,/^      - uses:/s/^          //p' "$workflow" >"$STUB/decide"
cat >"$STUB/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
jq -n --arg digest "$CANDIDATE" '$digest'
DOCKER
chmod +x "$STUB/bin/docker"
decide() {
  local tested key old
  old=sha256:$(printf '%064d' 9)
  tested=$(sed -n 's/^      TESTED: //p' "$workflow")
  # The rerun finished last. All outputs except the specified stale shard now report the candidate.
  key="\${{ needs.gate.outputs.tested_$1 }}"
  tested=${tested//"$key"/$old}
  tested=$(sed -E 's/\$\{\{ needs[.]gate[.]outputs[.]tested_[a-z0-9]+ \}\}/'"$candidate"'/g' <<<"$tested")
  CHECK=success HEAP=success GATE=success FORCED=false DRY_RUN=true IMAGE=stub \
    TESTED="$tested" CANDIDATE="$candidate" GITHUB_STEP_SUMMARY="$STUB/summary" bash -e "$STUB/decide"
}
for stale in 1 2 3 4; do
  check "shard $stale tested a different digest" says 'blocked: the release gate' decide "$stale"
done
check "all shards match" prints "would promote $candidate" decide none

FAIL_DEPLOY=1 check "deploy failure reaches the gate" says 'Gate deployment failed (7)' prepare build success
check "failed deployment stops browser setup" test ! -e "$STUB/finished-install"
# Publish waits for setup to start. dev up cannot finish until the notifier runs.
READABLE_ON=3 WAIT_FOR_NOTICE=1 check "notify while dev up is running" prepare build success
check "the notifier receives the job shard and candidate" grep -qx "frontend/scripts/notify-webv3-image.mjs build $manifest 1/4 1" "$STUB/notice"
check "both lanes record the settled digest" test -s "$STUB/prepare/1/base-before.json" -a -s "$STUB/prepare/2/base-before.json"
check "wait for the third manifest read before notifying" grep -qx 3 "$STUB/notice-read-count"
check "log all three manifest checks" test "$(grep -c "$manifest" "$STUB/prepare/notice.log")" = 3
GATE_TAG_WAIT_SECONDS=0 READABLE_ON=99 check "a missing manifest fails the gate" says 'GHCR did not serve' prepare build success
check "never announce an unreadable manifest" test ! -e "$STUB/notice"
FLAKY=1 check "recover from a jobs API error and delayed artifact" prepare reuse success
check "the recovered artifact supplies the digest" grep -qx "CANDIDATE=$manifest" "$STUB/env"
NO_ARTIFACT=1 check "a missing artifact exhausts retries" says 'Could not download webv3-candidate' prepare build success
PENDING=26 check "a long publish queue still resolves" prepare reuse success
check "queued publish slows to 30 second polls" grep -qx 30 "$STUB/sleeps"
check "handoff succeeds without a digest" prepare handoff success ''
check "handoff tells the workflow to skip testing" grep -qx MODE=handoff "$STUB/env"
check "handoff skips base wait" test ! -f "$STUB/prepare/1/base-before.json"
check "handoff sends no notice" test ! -f "$STUB/notice"
for conclusion in failure cancelled; do
  check "$conclusion blocks the gate" says "publish: $conclusion" prepare build "$conclusion"
  check "no stale artifact after $conclusion" test ! -f "$STUB/downloaded"
done
ATTEMPT=2 check "a retry reads the reused job and run artifact" prepare build success
check "a retry exports the published digest" grep -qx "CANDIDATE=$manifest" "$STUB/env"
check "a retry exports the original mode" grep -qx MODE=build "$STUB/env"
check "a retry never checks the manifest for a notice" test ! -s "$STUB/reads"
check "browser setup finished" test -f "$STUB/browser"
