#!/usr/bin/env bash
# Build every gate component from one checkout, and emit the same manifest
# digests that the private registry must report before deployment.
set -euo pipefail
[[ ${GITHUB_REF:?} == refs/heads/main && $(git rev-parse HEAD) == "${GITHUB_SHA:?}" ]] || exit 1
dir=${1:?output directory}
mkdir -p "$dir"
registry=registry-dev.lab/tadoku-dev-cli
prefix=webv3-gate
bazel_args=(--lockfile_mode=error --config=release --jobs=2)
declare -A targets=(
  [api]=//services/tadoku-api:branch_push
  [worker]=//services/tadoku-api/cmd/tadoku-worker:branch_push
  [tenant]=//.dev:tenant_push
)
bazel build "${bazel_args[@]}" "${targets[@]}"
for component in api worker tenant; do
  target=${targets[$component]}
  image=${target%:*}:image
  [[ $component != tenant ]] || image=//.dev:tenant_image
  path=$(bazel cquery "${bazel_args[@]}" --output=files "$image")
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
