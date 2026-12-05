#!/usr/bin/env bash
# Tests .claude/hooks/kubectl-context.sh with the PreToolUse JSON Claude Code sends for a Bash call.
set -euo pipefail

hook=$(git rev-parse --show-toplevel)/.claude/hooks/kubectl-context.sh
failures=0
expect() {
  local want=$1 name=$2 command=$3 got=allow out
  out=$(jq -n --arg c "$command" '{tool_name: "Bash", tool_input: {command: $c}}' | "$hook" 2>&1) || got=deny
  if [[ $got != "$want" || ($want == deny && $out != *homelab-talos-dev*) ]]; then
    echo "FAIL: $name: got $got, want $want: $out"
    failures=$((failures + 1))
  fi
}

expect allow "kubectl with the development context" 'kubectl --context homelab-talos-dev -n tdk-dev-data get pods'
expect allow "context given with =" 'kubectl get pods --context=homelab-talos-dev'
expect allow "kubectl config" 'kubectl config get-contexts'
expect allow "no kubectl" 'git status && echo kubectl-free'
expect allow "a script that sets the context itself" 'scripts/dev/branch-db inventory r1'
expect allow "kubectl named in text" $'python3 - <<EOF\nold = "development kubectl commands"\nEOF'
expect deny "kubectl after an environment assignment" 'KUBECONFIG=x kubectl get pods'
expect deny "kubectl in a command substitution" 'pods=$(kubectl get pods -o name)'
expect deny "kubectl without a context" 'kubectl -n tdk-dev-data get pods'
expect deny "kubectl with another context" 'kubectl --context homelab-talos-prod get pods'
expect deny "applying the dev base elsewhere" 'kubectl apply -k k8s/dev/base --context other'
expect deny "kubectl after a pipe" 'echo x | kubectl apply -f -'
expect deny "a second kubectl without a context" 'kubectl --context homelab-talos-dev get pods; kubectl delete pod x'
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
expect deny "a second context overrides the first" 'kubectl --context homelab-talos-dev --context homelab-talos-prod delete ns x'
expect deny "the dev context with another server" 'kubectl --context homelab-talos-dev --server https://prod:6443 get pods'
expect deny "the dev context with another kubeconfig" 'kubectl --context homelab-talos-dev --kubeconfig /x get pods'
expect deny "the dev context with another cluster" 'kubectl --context homelab-talos-dev --cluster=prod get pods'
expect allow "kubectl in a for loop with the context" 'for p in a b; do kubectl --context homelab-talos-dev delete pod $p; done'
expect allow "kubectl in prose" 'echo "use kubectl get pods"'
((failures == 0)) && echo "kubectl-context hook: all cases pass"
exit "$failures"
