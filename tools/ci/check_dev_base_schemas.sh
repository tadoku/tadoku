#!/usr/bin/env bash
# Renders the development base and validates it against the Kubernetes schemas, which kubeconform downloads. Only a
# failed download is retried; an invalid manifest fails at once, and so does a run that validated no resource.
# Usage: tools/ci/check_dev_base_schemas.sh [path to kubeconform]
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

manifests=$(kubectl --context homelab-talos-prod kustomize k8s/dev/base) # bare kubectl: kustomize renders locally and calls no cluster
for delay in 10 30 60 0; do
  if output=$("${1:-kubeconform}" -strict -summary -ignore-missing-schemas <<<"$manifests" 2>&1); then
    echo "$output"
    grep -q ' Valid: [1-9]' <<<"$output" && exit 0
    echo "kubeconform validated no resource" >&2
    exit 1
  fi
  echo "$output"
  if ((delay == 0)) || ! grep -qE 'downloading schema at|failed parsing schema from' <<<"$output"; then
    exit 1
  fi
  echo "A schema download failed; retrying in ${delay}s" >&2
  sleep "$delay"
done
