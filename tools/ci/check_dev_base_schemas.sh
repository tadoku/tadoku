#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
manifests=$(kubectl --context homelab-talos-prod kustomize k8s/dev/base) # bare kubectl: kustomize renders locally and calls no cluster
deadline=$((SECONDS + 60))
for delay in 2 5 10 0; do
  remaining=$((deadline - SECONDS))
  if ((remaining <= 0)); then
    echo "Kubernetes schema validation timed out" >&2
    exit 124
  fi
  if output=$(timeout --verbose --kill-after=5s "$remaining" "${1:-kubeconform}" -strict -summary -skip Backend,HTTPRoute,postgresql \
    -schema-location 'https://raw.githubusercontent.com/yannh/kubernetes-json-schema/d1c4696e4196b30341bd6831f1eaead0585ce936/master-standalone-strict/{{.ResourceKind}}{{.KindSuffix}}.json' \
    <<<"$manifests" 2>&1); then
    echo "$output"
    if ! grep -q '^Summary: .* - Valid: [1-9]' <<<"$output"; then
      echo "kubeconform validated no resources" >&2
      exit 1
    fi
    exit 0
  else
    status=$?
  fi
  echo "$output" >&2
  if ((status != 1 || delay == 0 || SECONDS + delay >= deadline)) || ! grep -Eq 'downloading schema at|failed parsing schema from' <<<"$output"; then
    exit "$status"
  fi
  echo "Schema download failed. Retrying in ${delay}s." >&2
  sleep "$delay"
done
