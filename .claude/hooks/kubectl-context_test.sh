#!/usr/bin/env bash
# Tests .claude/hooks/kubectl-context.sh with the PreToolUse JSON Claude Code sends for a Bash call.
set -euo pipefail

hook=$(git rev-parse --show-toplevel)/.claude/hooks/kubectl-context.sh
failures=0
expect() {
  local want=$1 name=$2 command=$3 got=allow out
  out=$(jq -n --arg c "$command" '{tool_name: "Bash", tool_input: {command: $c}}' | "$hook" 2>&1) || got=deny
  if [[ $got != "$want" || ($want == deny && $out != *homelab-talos-prod*) ]]; then
    echo "FAIL: $name: got $got, want $want: $out"
    failures=$((failures + 1))
  fi
}

expect allow "kubectl in a development namespace" 'kubectl --context homelab-talos-prod -n tdk-dev-data get pods'
expect allow "context and namespace given with =" 'kubectl get pods --context=homelab-talos-prod --namespace=tdk-dev-data'
expect allow "the long namespace flag" 'kubectl --context homelab-talos-prod --namespace tdk-dev-tadoku-api logs deploy/tadoku-api'
expect allow "the namespace flag joined" 'kubectl --context homelab-talos-prod -ntdk-dev-data get pods'
expect allow "the performance namespace" 'kubectl --context homelab-talos-prod -n tdk-perf get jobs'
expect allow "exec whose command names cluster words" 'kubectl --context homelab-talos-prod -n tdk-dev-data exec deploy/valkey -- valkey-cli get nodes'
expect allow "local kustomize with the context" 'kubectl --context homelab-talos-prod kustomize k8s/dev/base | kubeconform -strict'
expect allow "local kustomize without a context" 'kubectl kustomize k8s/dev/base'
expect allow "kubectl config" 'kubectl config get-contexts'
expect allow "no kubectl" 'git status && echo kubectl-free'
expect allow "a script that sets the context itself" 'scripts/dev/branch-db inventory r1'
expect allow "kubectl named in text" $'python3 - <<EOF\nold = "development kubectl commands"\nEOF'
expect deny "kubectl after an environment assignment" 'KUBECONFIG=x kubectl get pods'
expect deny "kubectl in a command substitution" 'pods=$(kubectl get pods -o name)'
expect deny "kubectl without a context" 'kubectl -n tdk-dev-data get pods'
expect deny "kubectl with another context" 'kubectl --context other -n tdk-dev-data get pods'
expect deny "the cluster context without a namespace" 'kubectl --context homelab-talos-prod get pods'
expect deny "another namespace" 'kubectl --context homelab-talos-prod -n kube-system get pods'
expect deny "a Tadoku namespace outside development" 'kubectl --context homelab-talos-prod -n tdk-prod get pods'
expect deny "a second namespace overrides the first" 'kubectl --context homelab-talos-prod -n tdk-dev-data get pods --namespace argocd'
expect deny "all namespaces" 'kubectl --context homelab-talos-prod -n tdk-dev-data get pods -A'
expect deny "all namespaces, long form" 'kubectl --context homelab-talos-prod get pods --all-namespaces'
expect deny "nodes" 'kubectl --context homelab-talos-prod -n tdk-dev-data get nodes'
expect deny "deleting a namespace" 'kubectl --context homelab-talos-prod -n tdk-dev-data delete ns tdk-dev-data'
expect deny "a cluster-scoped resource with its group" 'kubectl --context homelab-talos-prod -n tdk-dev-data get clusterrolebindings.rbac.authorization.k8s.io'
expect deny "a cluster-scoped resource in a list" 'kubectl --context homelab-talos-prod -n tdk-dev-data get pods,nodes'
expect deny "a cluster-scoped resource by name" 'kubectl --context homelab-talos-prod -n tdk-dev-data get pv/data'
expect deny "draining a node" 'kubectl --context homelab-talos-prod -n tdk-dev-data drain prod-kube-worker-min'
expect deny "kustomize piped into apply" 'kubectl kustomize k8s/dev/base | kubectl apply -f -'
expect deny "applying the dev base elsewhere" 'kubectl apply -k k8s/dev/base --context other'
expect deny "kubectl after a pipe" 'echo x | kubectl apply -f -'
expect deny "a second kubectl without a context" 'kubectl --context homelab-talos-prod -n tdk-dev-data get pods; kubectl delete pod x'
expect deny "kubectl in a for loop" 'for p in a b; do kubectl delete pod $p; done'
expect deny "kubectl as an if condition" 'if kubectl get ns x; then echo y; fi'
expect deny "negated kubectl" '! kubectl get pod x'
expect deny "kubectl in a group" '{ kubectl delete pod x; }'
expect deny "kubectl under timeout" 'timeout 30 kubectl apply -k k8s/dev/base'
expect deny "kubectl under env" 'env KUBECONFIG=/x kubectl get pods'
expect deny "kubectl by path" '/usr/local/bin/kubectl delete ns x'
expect deny "kubectl under xargs with options" 'echo a | xargs -n1 kubectl delete pod'
expect deny "kubectl under nohup" 'nohup kubectl get pods'
expect deny "kubectl under watch" 'watch kubectl get pods'
expect deny "kubectl in bash -c" 'bash -c "kubectl delete pod x"'
expect deny "a second context overrides the first" 'kubectl --context homelab-talos-prod --context other -n tdk-dev-data get pods'
expect deny "the context with another server" 'kubectl --context homelab-talos-prod -n tdk-dev-data --server https://x:6443 get pods'
expect deny "the context with another kubeconfig" 'kubectl --context homelab-talos-prod -n tdk-dev-data --kubeconfig /x get pods'
expect deny "the context with another cluster" 'kubectl --context homelab-talos-prod -n tdk-dev-data --cluster=x get pods'
expect deny "kustomize with another kubeconfig" 'kubectl --kubeconfig /x kustomize k8s/dev/base'
expect allow "kubectl in a for loop with the context" 'for p in a b; do kubectl --context homelab-talos-prod -n tdk-dev-data delete pod $p; done'
expect allow "kubectl in prose" 'echo "use kubectl get pods"'
expect allow "watch with its own -n" 'watch -n 2 kubectl --context homelab-talos-prod -n tdk-dev-data get pods'
expect allow "xargs with its own -n" 'echo a | xargs -n1 kubectl --context homelab-talos-prod -n tdk-dev-data delete pod'
expect allow "-A inside exec's command" 'kubectl --context homelab-talos-prod -n tdk-dev-tadoku-api exec deploy/tadoku-api -- grep -A 3 foo /tmp/bar'
expect allow "a quoted namespace" 'kubectl --context homelab-talos-prod -n "tdk-dev-data" get pods'
expect allow "cp from a development namespace" 'kubectl --context homelab-talos-prod -n tdk-dev-data cp tdk-dev-data/valkey-0:/data/dump.rdb /tmp/dump.rdb'
expect deny "a kustomize comment after a call" 'kubectl --context homelab-talos-prod -n kube-system get secrets # kubectl kustomize'
expect deny "a config comment after a call" 'kubectl get secrets -n kube-system # kubectl config'
expect deny "kustomize with a second kubectl" 'kubectl kustomize $(kubectl get secrets -n kube-system)'
expect deny "the context only after --" 'kubectl -n tdk-dev-data exec pod/x -- echo --context homelab-talos-prod'
expect deny "a namespace only in a comment" 'kubectl --context homelab-talos-prod get pods # -n tdk-dev-data'
expect deny "cp from another namespace" 'kubectl --context homelab-talos-prod -n tdk-dev-data cp kube-system/coredns-0:/etc/hosts /tmp/h'
expect deny "a raw API path" 'kubectl --context homelab-talos-prod -n tdk-dev-data get --raw /api/v1/namespaces/kube-system/secrets'
expect deny "kubectl proxy" 'kubectl --context homelab-talos-prod -n tdk-dev-data proxy'
expect deny "-A among combined short flags" 'kubectl --context homelab-talos-prod -n tdk-dev-data get pods -wA'
expect deny "another kubeconfig from the environment" 'KUBECONFIG=/x kubectl --context homelab-talos-prod -n tdk-dev-data get pods'
expect deny "admission policies" 'kubectl --context homelab-talos-prod -n tdk-dev-data get validatingadmissionpolicy protect-data'
expect deny "admission policy bindings" 'kubectl --context homelab-talos-prod -n tdk-dev-data get validatingadmissionpolicybindings'
expect deny "cluster-wide Cilium policies" 'kubectl --context homelab-talos-prod -n tdk-dev-data get ciliumclusterwidenetworkpolicies'
((failures == 0)) && echo "kubectl-context hook: all cases pass"
exit "$failures"
