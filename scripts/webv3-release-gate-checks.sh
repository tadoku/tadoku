# shellcheck shell=bash
# Runner, registry and rollout checks for scripts/webv3-release-gate.sh.

preflight() {
  local want nickname ssl found=false
  want=$(openssl x509 -noout -fingerprint -sha256 -in "$lab_ca") || fail "No Lab CA at $lab_ca."
  # certutil -L prints a nickname, then trust flags whose first field (SSL) must hold C, a trusted CA.
  while IFS=$'\t' read -r nickname ssl; do
    [[ $ssl == *C* ]] &&
      [[ $(certutil -L -d "sql:$HOME/.pki/nssdb" -n "$nickname" -a | openssl x509 -noout -fingerprint -sha256) == "$want" ]] &&
      found=true
  done < <(certutil -L -d "sql:$HOME/.pki/nssdb" | tail -n +5 |
    sed -nE 's/^(.*[^[:space:]])[[:space:]]+([^[:space:],]*),[^[:space:]]*,[^[:space:]]*[[:space:]]*$/\1\t\2/p')
  $found || fail "The NSS database $HOME/.pki/nssdb does not trust the Lab CA for SSL, so Chromium rejects branch hosts; add it" \
    "in the runner image with certutil -A -d sql:$HOME/.pki/nssdb -n 'Lab CA Root' -t C,, -i $lab_ca."
  # Retries ride out the development base rolling to the candidate; exit 60 is an untrusted certificate.
  local base=${GATE_BASE_URL:-https://next.tadoku.lab} code=0
  curl --silent --show-error --fail --max-time 15 --retry 3 --retry-delay 2 --retry-connrefused --output /dev/null \
    "$base/healthz" || code=$?
  ((code != 60)) || fail "curl does not trust $base; add the Lab CA to the system CA bundle in the runner image with" \
    "update-ca-certificates."
  ((code == 0)) || fail "curl cannot reach $base/healthz (curl exit $code)."
  echo "The runner trusts the Lab CA in its NSS database and system bundle."
}

webv3_index() {
  local repo=tadoku/tadoku/frontend-webv3 token
  token=$(curl -fsS --max-time 10 "https://ghcr.io/token?service=ghcr.io&scope=repository:$repo:pull" | jq -er .token) || return 1
  curl -fsS --max-time 10 -H "Authorization: Bearer $token" -H 'Accept: application/vnd.oci.image.index.v1+json' \
    "https://ghcr.io/v2/$repo/manifests/$1"
}

# A different base alone can just mean Image Updater is behind.
superseding_digest() {
  local base latest
  base=$(jq -er .digest <<<"$2") || return 0
  [[ $base != "$1" ]] || return 0
  latest=$(webv3_index latest | sha256sum | cut -d' ' -f1) || return 0
  if [[ $base == "sha256:$latest" ]]; then
    echo "$base"
  fi
}

# await already saw the candidate settle. Once the deployment requests a
# different digest, verify cannot pass, even if the old pods still serve.
report_replacement() {
  local digest
  digest=$(kubectl --context "$context" -n "$namespace" get deployment frontend-webv3 --request-timeout=5s -o json |
    jq -er '.spec.template.spec.containers[] | select(.name == "frontend-webv3") | .image | capture("@(?<digest>sha256:[0-9a-f]{64})$").digest') || return 1
  [[ $digest != "$CANDIDATE" ]] || return 1
  echo "::error::Candidate $CANDIDATE was superseded. The development base now requests $digest."
}

watch_recheck() {
  while ! report_replacement; do
    sleep 5
  done
  exit 1
}

stop_recheck() {
  local monitor=$1 suite=$2
  if [[ -n $monitor ]]; then
    kill -- "-$monitor" 2>/dev/null || true
    wait "$monitor" 2>/dev/null || true
  fi
  if [[ -n $suite ]]; then
    kill "$suite" 2>/dev/null || true
    wait "$suite" || true
  fi
  trap - HUP INT TERM
}

run_browser_tests() {
  local config=$1 evidence=$2 suite='' monitor first status=0
  shift 2
  local -a command=(timeout --kill-after=60 "${GATE_SUITE_TIMEOUT:-1800}" pnpm --filter webv3 test:e2e "$@")
  # A failed-jobs rerun can keep the first attempt's build artifact.
  if [[ ${MODE:-} != reuse && (${MODE:-} != build || ${GITHUB_RUN_ATTEMPT:-1} == 1) ]]; then
    (cd "$root/frontend" && PLAYWRIGHT_OUTPUT_DIR="$evidence/playwright" "${command[@]}")
    return
  fi

  # Only the lane prints the annotation. The suite can finish after the
  # monitor detects a replacement but before the monitor exits.
  local replacement=$evidence/replacement.txt
  : >"$replacement" || fail "Cannot reset $replacement."

  # Defer interruption until we have the PIDs of both jobs we started.
  local interrupted=''
  trap 'interrupted=TERM' TERM
  trap 'interrupted=INT' INT
  trap 'interrupted=HUP' HUP

  # Give the monitor its own process group so its sleep or kubectl stops
  # with it. GNU timeout forwards TERM to the entire browser process group.
  set -m
  KUBECONFIG="$config" watch_recheck >>"$replacement" &
  monitor=$!
  set +m
  if [[ -z $interrupted ]]; then
    (cd "$root/frontend" && PLAYWRIGHT_OUTPUT_DIR="$evidence/playwright" exec "${command[@]}") &
    suite=$!
  fi
  trap 'stop_recheck "$monitor" "$suite"; kill -TERM "$BASHPID"' TERM
  trap 'stop_recheck "$monitor" "$suite"; kill -INT "$BASHPID"' INT
  trap 'stop_recheck "$monitor" "$suite"; kill -HUP "$BASHPID"' HUP
  [[ -z $interrupted ]] || kill -s "$interrupted" "$BASHPID"
  wait -n -p first "$suite" "$monitor" || status=$?
  if [[ $first == "$monitor" ]]; then
    cat "$replacement" >&2
    stop_recheck '' "$suite"
    exit 1
  fi
  stop_recheck "$monitor" ''
  if [[ -s $replacement ]]; then
    cat "$replacement" >&2
  elif ((status != 0)); then
    # A failure between polls skips verify. Check for a replacement one last time.
    KUBECONFIG="$config" report_replacement >&2 || true
  fi
  return "$status"
}

# A registry can serve a tag's previous manifest for a while after a push.
tagged() {
  local ref=$1 want=$2 wait=${GATE_TAG_WAIT_SECONDS:-120} got
  local deadline=$((SECONDS + wait))
  require_digest "$want"
  while :; do
    got=$(timeout 30 docker buildx imagetools inspect "$ref" --format '{{json .Manifest.Digest}}' | jq -r .) || got=''
    if [[ $got == "$want" ]] || ((SECONDS >= deadline)); then break; fi
    echo "$ref names ${got:-nothing readable}; waiting for $want."
    sleep 5
  done
  [[ -z ${GITHUB_STEP_SUMMARY:-} ]] || echo "- ${ref##*:}: \`${got:-unreadable}\`" >>"$GITHUB_STEP_SUMMARY"
  [[ $got == "$want" ]] || fail "$ref names ${got:-nothing readable}, not the tested $want, after ${wait}s."
  echo "$ref names $want."
}

# An old pod can still serve during rollout. Read the build's unique run ID from the tested image, including on
# rechecks where neither the workflow run nor its source commit necessarily identifies the published build.
serving() {
  local image=$1 base=${GATE_PROD_URL:-https://tadoku.app} marker attempt consecutive=0
  local response guest='/admin/contests?log=00000000-0000-4000-8000-000000003643'
  local failure='%{onerror}%{stderr}GET %{url.path} failed (curl %{exitcode}, elapsed seconds)'
  failure+=' dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} first_byte=%{time_starttransfer} total=%{time_total}\n'
  require_digest "${image##*@}"
  if ! marker=$(docker run --rm --network none --entrypoint cat "$image" /app/public/webv3-release.txt) ||
    [[ ! $marker =~ ^[0-9]+$ ]]; then
    fail "Cannot read the release marker from $image."
  fi

  # The first render stalled for 33 seconds after readiness passed (#3643). Require 40 seconds of good samples.
  for ((attempt = 1; attempt <= 60; attempt++)); do
    # Bash drops NULs in command substitution. Replace each with a byte that matches neither expected body.
    if response=$(curl -sS --max-time 2 -H 'Cache-Control: no-cache' -w "%{http_code}$failure" "$base/webv3-release.txt" | tr '\000' '?') &&
      [[ $response == "$marker"$'\n200' ]] &&
      response=$(curl -sS --max-time 2 -w "%{http_code}$failure" "$base/healthz" | tr '\000' '?') &&
      [[ $response == $'ok\n200' ]] &&
      response=$(curl -sS --max-time 15 -o /dev/null -w "%{http_code} %{redirect_url}$failure" "$base$guest") &&
      [[ $response == '307 https://account.tadoku.app/login?'* ]]; then
      consecutive=$((consecutive + 1))
      if ((consecutive == 9)); then
        echo "$base is serving $image (build $marker)."
        return
      fi
    else
      echo "Attempt $attempt: waiting for $base to serve build $marker, pass health checks and redirect guests to login."
      if ((consecutive > 0)); then
        echo "::warning::Webv3 failed a rollout check after $consecutive good samples. Restarting the check."
      fi
      consecutive=0
    fi
    sleep 5
  done
  fail "$base did not serve $image consistently after promotion. The prod tag has already moved."
}
