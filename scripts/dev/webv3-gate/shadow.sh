#!/usr/bin/env bash
# Called by the main-only shadow jobs. A workflow attempt owns the lease
# through completion so a late shard can never race the next reset.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
gate=scripts/dev/webv3-gate
suite=scripts/webv3-release-gate.sh
evidence=${RUNNER_TEMP:?}/shadow
mkdir -p "$evidence"
[[ ${DRY_RUN:?} == true && ${GITHUB_EVENT_NAME:?} == workflow_dispatch ]] || exit 1
# Setup runs in its own step, without the lease credentials or test accounts.
if [[ ${1:?} == setup ]]; then
  mode=${2:?}
  [[ $mode == test || $mode == prepare ]] || exit 1
  if [[ $mode == prepare ]]; then
    scripts/dev/webv3-gate/images.sh "${RUNNER_TEMP:?}/shadow" &
    push=$!
    trap 'wait "$push" || :' EXIT
  fi
  (
    cd frontend
    pnpm install --frozen-lockfile --filter frontend --filter webv3...
    pnpm --filter paper-ui build
    if [[ $mode == test ]]; then
      pnpm --filter webv3 exec playwright install chromium webkit
    fi
  )
  if [[ $mode == prepare ]]; then
    trap - EXIT
    wait "$push"
  fi
  exit
fi

if [[ ${GATE_FORCE_FAILURE:?} == true ]]; then
  "$suite" force-failure
  trap 'rm -f frontend/apps/webv3/e2e/release-gate-forced-failure.spec.ts' EXIT
fi
# Both processes discover exactly the same suite, including a forced failure.
export GATE_FORCE_FAILURE=false
cluster() {
  KUBECONFIG=/run/secrets/tadoku-release-gate/kubeconfig node "$gate/environment.cjs" "$1" "$evidence"
}

if [[ ${1:?} == prepare ]]; then
  cluster prepare
  node "$gate/isolation.mjs"
  "$suite" discover >"$evidence/discovered.json"
  jq -e 'length > 0' "$evidence/discovered.json" >/dev/null
  cluster verify
  pin=$(jq -c --arg plan "$(sha256sum "$evidence/discovered.json" | cut -d' ' -f1)" \
    --rawfile api "$evidence/api.image" --rawfile worker "$evidence/worker.image" \
    '{plan:$plan,api:$api,worker:$worker,state:.}' "$evidence/gate.json")
  echo "pin=$pin" >>"${GITHUB_OUTPUT:?}"
  exit
fi

[[ $1 == test && ${PAIR:?} =~ ^[123]$ ]] || exit 1
jq -ce '.state' <<<"${PIN:?}" >"$evidence/gate.json"
for part in api worker; do jq -jer --arg key "$part" '.[$key]' <<<"$PIN" >"$evidence/$part.image"; done
GATE_PLAN_SHA=$(jq -er '.plan | select(test("^[a-f0-9]{64}$"))' <<<"$PIN")
export GATE_PLAN_SHA
cluster verify
while IFS= read -r line; do
  if [[ $line =~ ^(E2E_READER_EMAIL|E2E_READER_PASSWORD|E2E_SECOND_EMAIL|E2E_SECOND_PASSWORD)=(.*)$ ]]; then
    export "${BASH_REMATCH[1]}=${BASH_REMATCH[2]}"
  fi
done </run/secrets/tadoku-release-gate/fixtures.env
pids=()
for slot in "$((PAIR * 2 - 1))" "$((PAIR * 2))"; do
  route=webv3-gate-0000000$slot
  mkdir -p "$evidence/$slot"
  printf 'ROUTE=%s\nWEBV3_BASE_URL=https://%s.next.tadoku.lab\nTADOKU_API_URL=https://%s.tadoku.lab/api/internal\n' \
    "$route" "$route" "$route" >"$evidence/$slot/route.env"
  GATE_SHARD=$slot/6 "$suite" test "$evidence/$slot" &
  pids+=("$!")
done
status=0
for pid in "${pids[@]}"; do wait "$pid" || status=1; done
cluster verify
exit "$status"
