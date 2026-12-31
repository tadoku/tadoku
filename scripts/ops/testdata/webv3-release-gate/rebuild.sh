#!/usr/bin/env bash
index_digest() {
  local file="$STUB/$1" digest
  jq -n --arg image "sha256:$(printf '%064d' "$2")" --arg attestation "sha256:$(printf '%064d' "$3")" '
    {schemaVersion:2, mediaType:"application/vnd.oci.image.index.v1+json", manifests:[
      {mediaType:"application/vnd.oci.image.manifest.v1+json", digest:$image, platform:{os:"linux",architecture:"amd64"}},
      {mediaType:"application/vnd.oci.image.manifest.v1+json", digest:$attestation, platform:{os:"unknown",architecture:"unknown"},
       annotations:{"vnd.docker.reference.type":"attestation-manifest","vnd.docker.reference.digest":$image}}]}' >"$file"
  digest=sha256:$(sha256sum "$file" | cut -d' ' -f1)
  mv "$file" "$STUB/$digest"
  echo "$digest"
}

rebuild_cases() {
  local candidate old different
  candidate=$(index_digest new 1 2)
  old=$(index_digest old 1 3)
  different=$(index_digest different 4 5)
  export candidate
  cat >"$STUB/deploy-bin/curl" <<'CURL'
#!/usr/bin/env bash
case "$*" in
  *ghcr.io/token*) echo '{"token":"anonymous"}' ;;
  *ghcr.io/v2/tadoku/tadoku/frontend-webv3/manifests/*) url=${!#}; cat "$STUB/${url##*/}" ;;
  *) printf 'x-dev-backend: frontend-webv3.tdk-dev-frontend-webv3.svc.cluster.local\r\nx-dev-selected: r1\r\n' ;;
esac
CURL
  local -x RUNNING=$old
  REQUESTED=$old check "an outdated pod spec fails" says "never settled" await_base "$candidate"
  check "await accepts an attestation-only rebuild" prints "The development base runs $candidate" await_base "$candidate"
  echo '{"passed":true}' >"$STUB/deploy/suite.json"
  verify_rebuild() {
    PATH="$STUB/deploy-bin:$PATH" KUBECONFIG='' GITHUB_OUTPUT="$STUB/promote" "$tool" verify "$candidate" "$STUB/deploy"
  }
  check "verify accepts the same running index" verify_rebuild
  check "verify promotes the requested index" grep -qx "tested_digest=$candidate" "$STUB/promote"
  RUNNING=$candidate check "a changed image ID still fails" says "base changed" verify_rebuild
  POD_UID=b check "replacing the pod still fails" says "base changed" verify_rebuild
  RUNNING=$different
  check "a different executable image fails" says "never settled" await_base "$candidate"
  rm "$STUB/$different"
  check "an unavailable index fails" says "never settled" await_base "$candidate"
  cp "$STUB/$old" "$STUB/$different"
  check "an index with the wrong checksum fails" says "never settled" await_base "$candidate"
}
rebuild_cases
