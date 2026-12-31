#!/usr/bin/env bash
# Usage: tools/ci/ci_input_changes.sh
#
# Resolves the last verified revision (HEAD^1 on pull requests, PREVIOUS_RELEASE on main releases)
# and classifies whether Go module/source, OpenAPI, development-image, or E2E golden-refusal inputs
# changed since then. Fails closed (all true) when no comparison base can be verified.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
base=
if [[ ${GITHUB_EVENT_NAME:-} == pull_request ]]; then
  if git -C "$root" rev-parse --verify --quiet HEAD^1^{commit} >/dev/null; then
    base=HEAD^1
  fi
elif [[ ${PREVIOUS_RELEASE:-} =~ ^[0-9a-f]{40}$ ]] &&
  { git -C "$root" cat-file -e "$PREVIOUS_RELEASE^{commit}" 2>/dev/null ||
    git -C "$root" fetch --no-tags --depth=1 origin "$PREVIOUS_RELEASE"; }; then
  base=$PREVIOUS_RELEASE
fi

changed() {
  if [[ -z $base ]]; then
    echo true
  elif git -C "$root" diff --quiet "$base" HEAD -- "$@"; then
    echo false
  else
    echo true
  fi
}

if [[ -z $base ]]; then
  go_changed=true
else
  go_changed=$(python3 "$root/tools/ci/go_tidy_needed.py" "$root" "$base") || go_changed=true
  [[ $go_changed == false ]] || go_changed=true
fi

openapi_changed=$(changed \
  services/tadoku-api/spec services/tadoku-api/generated/openapi services/tadoku-email/spec \
  scripts/generate-openapi.sh tools/oapi-codegen tools/bazel .bazelversion .bazelrc REPO.bazel \
  MODULE.bazel MODULE.bazel.lock go.mod go.sum \
  tools/ci/ci_input_changes.sh \
  .github/workflows/build-bazel.yaml .github/workflows/release-bazel.yaml)

dev_images_changed=$(changed \
  .dev/seed.sql .dev/tenant.sh ':(glob).dev/*.yaml' scripts/dev/seed k8s/dev/base/flipt/features.yaml \
  tools/ci/dev_image_targets tools/ci/ci_input_changes.sh tools/bazel \
  ':(glob)**/BUILD' ':(glob)**/BUILD.bazel' ':(glob)**/*.bzl' \
  .bazelversion .bazelrc REPO.bazel MODULE.bazel MODULE.bazel.lock \
  .github/workflows/build-bazel.yaml .github/workflows/release-bazel.yaml)

golden_refusal_changed=$(changed \
  services/tadoku-api/e2e tools/ci/check_e2e_golden_refusal.sh tools/bazel \
  .bazelversion .bazelrc REPO.bazel MODULE.bazel MODULE.bazel.lock \
  tools/ci/ci_input_changes.sh \
  .github/workflows/build-bazel.yaml .github/workflows/release-bazel.yaml)

out="base=$base
go_changed=$go_changed
openapi_changed=$openapi_changed
dev_images_changed=$dev_images_changed
golden_refusal_changed=$golden_refusal_changed"

echo "$out"
if [[ -n ${GITHUB_OUTPUT:-} ]]; then
  printf '%s\n' "$out" >>"$GITHUB_OUTPUT"
fi
