#!/usr/bin/env bash
# Build every gate component from one checkout, and emit the same manifest
# digests that the private registry must report before deployment.
set -euo pipefail
dir=$(realpath -m "${1:?output directory}")
cd "$(git rev-parse --show-toplevel)"
[[ ${GITHUB_REF:?} == refs/heads/main && $(git rev-parse HEAD) == "${GITHUB_SHA:?}" ]] || exit 1
mkdir -p "$dir"
registry="registry-dev.lab/tadoku-dev-cli"
prefix=webv3-gate
bazel_args=(--lockfile_mode=error --config=release --jobs=2)
declare -A targets=(
  [api]=//services/tadoku-api:branch_push
  [worker]=//services/tadoku-api/cmd/tadoku-worker:branch_push
  [tenant]=//.dev:tenant_push
)
# Read the layouts directly, including when only top-level cache hits
# are downloaded. Building the push executables alone is insufficient.
declare -A images=(
  [api]=//services/tadoku-api:image
  [worker]=//services/tadoku-api/cmd/tadoku-worker:image
  [tenant]=//.dev:tenant_image
)
bazel build "${bazel_args[@]}" "${targets[@]}" "${images[@]}"
for component in api worker tenant; do
  target=${targets[$component]}
  path=$(bazel cquery "${bazel_args[@]}" --output=files "${images[$component]}")
  digest=$(jq -er '.manifests | select(length == 1) | .[0].digest' "$path/index.json")
  [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || exit 1
  repo=$registry/$prefix-$component
  bazel run "${bazel_args[@]}" "$target" -- --repository "$repo" --tag "$GITHUB_SHA"
  # A failed push, missing blob or registry changing the manifest must
  # prevent the gate from creating even the seed Job.
  curl -fsS --max-time 15 -H 'Accept: application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json' \
    "https://${registry%%/*}/v2/${repo#*/}/manifests/$digest" >"$dir/$component.json"
  [[ sha256:$(sha256sum "$dir/$component.json" | cut -d' ' -f1) == "$digest" ]] || exit 1
  printf '%s@%s\n' "$repo" "$digest" >"$dir/$component.image"
done
