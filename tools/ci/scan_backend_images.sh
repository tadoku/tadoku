#!/usr/bin/env bash
# Usage: tools/ci/scan_backend_images.sh
#
# Builds //:push_images with --config=release, resolves the OCI image layouts behind every
# production oci_push target, refreshes the Trivy vulnerability DB once, and scans all images
# in bounded parallel batches of four using in-memory artifact caching.
set -euo pipefail

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
trivy --version | grep -Fx 'Version: 0.77.0'

work="$(mktemp -d "${RUNNER_TEMP:-/tmp}/tadoku-trivy-scan.XXXXXX")"
pids=()
logs=()
scan_status=0

cleanup() {
  local pid
  for pid in ${pids[@]+"${pids[@]}"}; do
    wait "$pid" 2>/dev/null || true
  done
  chmod -R u+w "$work" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

# Scan the OCI layouts behind the same push targets that publish below.
bazel build --lockfile_mode=error --config=release //:push_images
images="$work/backend-images"
bazel cquery --lockfile_mode=error --config=release --output=files \
  'labels(image, kind("oci_push", labels(data, //:push_images)))' > "$images"
test -s "$images"

trivy image --download-db-only --no-progress

scan_one() {
  local image=$1 layout=$2
  local digest rc=0
  digest=$(jq -er '.manifests[0].digest' "$image/index.json")
  echo "$image $digest"
  # rules_oci can symlink layer blobs and emit read-only output directories.
  mkdir -p "$layout"
  cp -RL --no-preserve=mode --reflink=auto "$image/." "$layout"
  trivy image \
    --skip-db-update \
    --cache-backend memory \
    --no-progress \
    --exit-code 1 \
    --ignore-unfixed \
    --scanners vuln \
    --severity CRITICAL,HIGH \
    --input "$layout" || rc=$?
  chmod -R u+w "$layout" 2>/dev/null || true
  rm -rf "$layout"
  return "$rc"
}

wait_batch() {
  local i
  for i in "${!pids[@]}"; do
    wait "${pids[$i]}" || scan_status=1
    cat "${logs[$i]}"
  done
  pids=()
  logs=()
}

idx=0
while IFS= read -r image; do
  [[ -n $image ]] || continue
  idx=$((idx + 1))
  log="$work/$idx.log"
  scan_one "$image" "$work/$idx-layout" >"$log" 2>&1 &
  pids+=("$!")
  logs+=("$log")
  if (( ${#pids[@]} == 4 )); then
    wait_batch
  fi
done < "$images"
wait_batch
(( idx > 0 ))
exit "$scan_status"
