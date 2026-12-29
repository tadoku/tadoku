#!/usr/bin/env bash
set -euo pipefail

trivy --version | grep -Fx 'Version: 0.77.0'
# Scan the OCI layouts behind the same push targets that publish below.
bazel build --lockfile_mode=error --config=release //:push_images
images="$RUNNER_TEMP/backend-images"
bazel cquery --lockfile_mode=error --config=release --output=files \
  'labels(image, kind("oci_push", labels(data, //:push_images)))' > "$images"
test -s "$images"

scan_status=0
while read -r image; do
  digest=$(jq -er '.manifests[0].digest' "$image/index.json")
  echo "$image $digest"
  # rules_oci can symlink layer blobs. Trivy requires regular files.
  layout="$RUNNER_TEMP/$image"
  mkdir -p "$layout"
  cp -RL --reflink=auto "$image/." "$layout"
  trivy image \
    --exit-code 1 \
    --ignore-unfixed \
    --scanners vuln \
    --severity CRITICAL,HIGH \
    --input "$layout" || scan_status=1
done < "$images"
exit "$scan_status"
