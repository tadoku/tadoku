# shellcheck shell=bash
# The release gate's checks of the runner (preflight) and the registry (tagged). scripts/webv3-release-gate.sh sources
# this file and documents both commands.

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
