#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo_root"

trivy --version | grep -Fx 'Version: 0.77.0'
# Production Go binaries set pure = "on" directly, so Linux x86_64 builds match --config=release
# without switching build options and discarding the analysis cache after Build and run tests.
release_flags=()
if [[ $(uname -s) != Linux || $(uname -m) != x86_64 ]]; then
  release_flags=(--config=release)
fi
# Scan the OCI layouts behind the same push targets that publish below.
bazel build --lockfile_mode=error ${release_flags[@]+"${release_flags[@]}"} //:push_images
images="$RUNNER_TEMP/backend-images"
bazel cquery --lockfile_mode=error ${release_flags[@]+"${release_flags[@]}"} --output=files \
  'labels(image, kind("oci_push", labels(data, //:push_images)))' > "$images"
test -s "$images"

trivy_db_dir="${TRIVY_DB_DIR:-/home/runner/trivy-db}"
trivy_cache="$RUNNER_TEMP/trivy-cache"
mkdir -p "$trivy_cache"
trivy_db_args=()
if [[ -r "$trivy_db_dir/.lock" ]]; then
  exec 9<"$trivy_db_dir/.lock"
  flock --shared 9
  if [[ -r "$trivy_db_dir/db/trivy.db" && -r "$trivy_db_dir/db/metadata.json" ]] &&
    jq -e '(.NextUpdate | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601) > now' \
      "$trivy_db_dir/db/metadata.json" >/dev/null 2>&1; then
    ln -s "$trivy_db_dir/db" "$trivy_cache/db"
    trivy_db_args=(--skip-db-update)
    echo "Using prewarmed Trivy DB from $trivy_db_dir"
  else
    exec 9<&-
  fi
fi

scan_status=0
while read -r image; do
  digest=$(jq -er '.manifests[0].digest' "$image/index.json")
  echo "$image $digest"
  # rules_oci can symlink layer blobs. Trivy requires regular files.
  layout="$RUNNER_TEMP/$image"
  mkdir -p "$layout"
  cp -RL --reflink=auto "$image/." "$layout"
  trivy image \
    --cache-dir "$trivy_cache" \
    "${trivy_db_args[@]}" \
    --exit-code 1 \
    --ignore-unfixed \
    --scanners vuln \
    --severity CRITICAL,HIGH \
    --input "$layout" || scan_status=1
done < "$images"
exit "$scan_status"
