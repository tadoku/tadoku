#!/usr/bin/env bash
# Claude Code PreToolUse hook for Bash: every kubectl call an agent runs names --context homelab-talos-prod and a
# Tadoku development namespace (-n tdk-dev-<name> or -n tdk-perf), so agents reach only Tadoku's development
# namespaces of the shared homelab production cluster, never its other namespaces or cluster-scoped resources.
# kubectl config and kubectl kustomize (local rendering, no cluster access) are exempt.
# ponytail: splits the command on ; & | and newlines, so kubectl inside quotes or $(...) is judged by its segment;
# resources are matched by name, so cluster-scoped objects inside an applied file are left to RBAC.
set -euo pipefail

command=$(jq -r '.tool_input.command // ""')
# kubectl, by name or path, in command position: first in a segment or after $( or `, behind any VAR=value, shell
# keyword (do, then, if, !, {) or wrapper (sudo, env, timeout N, xargs -opts, nohup, watch, sh -c ").
prefix='[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*|sudo|exec|command|time|nohup|watch|env|timeout|xargs|-[^[:space:]]+|[0-9]+[smhd]?'
prefix+='|do|then|else|if|elif|while|until|!|\{|\(|(ba|z)?sh[[:space:]]+-c[[:space:]]+["'\'']?'
call="(^|[(\`])[[:space:]]*(($prefix)[[:space:]]*)*([^[:space:]\"']*/)?kubectl([[:space:]]|$)"
context=homelab-talos-prod
namespace='tdk-dev-[a-z0-9-]+|tdk-perf'
cluster_scoped='no|nodes?|ns|namespaces?|pv|persistentvolumes?|sc|storageclass(es)?|crds?|customresourcedefinitions?'
cluster_scoped+='|clusterroles?|clusterrolebindings?|clusterissuers?|gatewayclass(es)?|ingressclass(es)?|priorityclass(es)?'
cluster_scoped+='|csr|certificatesigningrequests?|apiservices?|(mutating|validating)webhookconfigurations?'
cluster_scoped+='|cordon|uncordon|drain|taint|cluster-info'
deny() {
  echo "Run kubectl with --context $context and -n tdk-dev-<name> or -n tdk-perf: agents use only Tadoku's" \
    "development namespaces of the shared cluster, never -A or cluster-scoped resources. Blocked: $segment" >&2
  exit 2
}
while IFS= read -r segment; do
  [[ $segment =~ $call ]] || continue
  [[ $segment =~ kubectl[[:space:]]+config([[:space:]]|$) ]] && continue
  # A second --context, or --server, --cluster or --kubeconfig, would aim the call elsewhere.
  [[ $segment =~ --context.*--context|--(server|cluster|kubeconfig)([=[:space:]]|$) ]] && deny
  [[ $segment =~ kubectl([[:space:]]+--context[=[:space:]]$context)?[[:space:]]+kustomize([[:space:]]|$) ]] && continue
  [[ $segment =~ --context[=[:space:]]$context([[:space:]]|$) ]] || deny
  [[ $segment =~ (^|[[:space:]])(-A|--all-namespaces)([=[:space:]]|$) ]] && deny
  read -ra words <<<"$segment"
  named=''
  for ((i = 0; i < ${#words[@]}; i++)); do
    word=${words[i]}
    case $word in
      --) break ;; # the rest belongs to exec's or run's command
      -n | --namespace) value=${words[i + 1]:-} ;;
      --namespace=*) value=${word#*=} ;;
      -n*) value=${word#-n} value=${value#=} ;;
      -*) continue ;;
      *)
        IFS=, read -ra resources <<<"${word,,}"
        for resource in "${resources[@]}"; do
          resource=${resource%%/*}
          [[ ${resource%%.*} =~ ^($cluster_scoped)$ ]] && deny
        done
        continue
        ;;
    esac
    [[ $value =~ ^($namespace)$ ]] || deny
    named=1
  done
  [[ -n $named ]] || deny
done < <(tr ';&|' '\n\n\n' <<<"$command")
