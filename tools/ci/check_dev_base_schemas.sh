#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
kubectl --context homelab-talos-prod kustomize k8s/dev/base |  # bare kubectl: kustomize renders locally and calls no cluster
  "${1:-kubeconform}" -strict -summary -skip Backend,HTTPRoute,postgresql \
    -schema-location 'https://raw.githubusercontent.com/yannh/kubernetes-json-schema/d1c4696e4196b30341bd6831f1eaead0585ce936/master-standalone-strict/{{.ResourceKind}}{{.KindSuffix}}.json'
