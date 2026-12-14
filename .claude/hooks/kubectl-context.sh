#!/usr/bin/env bash
# Claude Code PreToolUse hook for Bash: every kubectl call an agent runs names --context homelab-talos-prod and a
# Tadoku development namespace (-n tdk-dev-<name> or -n tdk-perf), so agents reach only Tadoku's development
# namespaces of the shared homelab production cluster, never its other namespaces or cluster-scoped resources.
# kubectl config and kubectl kustomize (local rendering, no cluster access) are exempt as a segment's only call.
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
word_call='(^|[/(`])kubectl$'
cluster_scoped='no|nodes?|ns|namespaces?|pv|persistentvolumes?|sc|storageclass(es)?|crds?|customresourcedefinitions?'
cluster_scoped+='|clusterroles?|clusterrolebindings?|clusterissuers?|gatewayclass(es)?|ingressclass(es)?'
cluster_scoped+='|priorityclass(es)?'
cluster_scoped+='|csr|certificatesigningrequests?|apiservices?|(mutating|validating)webhookconfigurations?'
cluster_scoped+='|(validating|mutating)admissionpolic(y|ies)|(validating|mutating)admissionpolicybindings?'
cluster_scoped+='|ciliumclusterwidenetworkpolic(y|ies)|ccnp|runtimeclass(es)?|csidrivers?|csinodes?'
cluster_scoped+='|volumesnapshotclass(es)?|volumeattachments?'
cluster_scoped+='|cordon|uncordon|drain|taint|cluster-info|proxy'
deny() {
  echo "Run kubectl with --context $context and -n tdk-dev-<name> or -n tdk-perf: agents use only Tadoku's" \
    "development namespaces of the shared cluster, never -A or cluster-scoped resources. Blocked: $segment" >&2
  exit 2
}
while IFS= read -r segment; do
  [[ $segment == \#* ]] && continue
  segment=${segment%%[[:space:]]#*} # a shell comment is not part of the call
  [[ $segment =~ $call ]] || continue
  head=${segment%%[[:space:]]--[[:space:]]*} # what follows -- belongs to exec's or run's command
  # config and kustomize are exempt only as the segment's one kubectl call.
  calls=$(grep -oE '(^|[^[:alnum:]_-])kubectl([^[:alnum:]_-]|$)' <<<"$segment" | wc -l)
  exempt="${call%kubectl*}kubectl([[:space:]]+--context[=[:space:]]$context)?[[:space:]]+"
  ((calls == 1)) && [[ $head =~ ${exempt}config([[:space:]]|$) ]] && continue
  # A second --context, or --server, --cluster, --kubeconfig or KUBECONFIG, would aim the call elsewhere.
  [[ $head =~ --context.*--context|--(server|cluster|kubeconfig)([=[:space:]]|$)|(^|[[:space:]])KUBECONFIG= ]] && deny
  ((calls == 1)) && [[ $head =~ ${exempt}kustomize([[:space:]]|$) ]] && continue
  [[ $head =~ --context[=[:space:]]$context([[:space:]]|$) ]] || deny
  [[ $head =~ (^|[[:space:]])(--all-namespaces|--raw)([=[:space:]]|$)|(^|[[:space:]])-[a-zA-Z]*A ]] && deny
  read -ra words <<<"${head//[\"\']/}"
  first=0 # the wrapper's own flags (watch -n 2, xargs -n1) come before kubectl
  for ((i = 0; i < ${#words[@]}; i++)); do
    [[ ${words[i]} =~ $word_call ]] && first=$((i + 1)) && break
  done
  named=''
  for ((i = first; i < ${#words[@]}; i++)); do
    word=${words[i]}
    case $word in
      -n | --namespace) value=${words[i + 1]:-} ;;
      --namespace=*) value=${word#*=} ;;
      -n*) value=${word#-n} value=${value#=} ;;
      -*) continue ;;
      *)
        # kubectl cp names its pod's namespace as <namespace>/<pod>:<path>.
        if [[ $word =~ ^([^/:]+)/[^:]*: ]]; then
          [[ ${BASH_REMATCH[1]} =~ ^($namespace)$ ]] || deny
          continue
        fi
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
