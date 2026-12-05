#!/usr/bin/env bash
# Claude Code PreToolUse hook for Bash: every kubectl call an agent runs names --context homelab-talos-dev, so
# nothing reaches another cluster and k8s/dev/base is applied nowhere else. kubectl config is exempt.
# ponytail: splits the command on ; & | and newlines, so kubectl inside quotes or $(...) is judged by its segment.
set -euo pipefail

command=$(jq -r '.tool_input.command // ""')
# kubectl, by name or path, in command position: first in a segment or after $( or `, behind any VAR=value, shell
# keyword (do, then, if, !, {) or wrapper (sudo, env, timeout N, xargs -opts, nohup, watch, sh -c ").
prefix='[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*|sudo|exec|command|time|nohup|watch|env|timeout|xargs|-[^[:space:]]+|[0-9]+[smhd]?'
prefix+='|do|then|else|if|elif|while|until|!|\{|\(|(ba|z)?sh[[:space:]]+-c[[:space:]]+["'\'']?'
call="(^|[(\`])[[:space:]]*(($prefix)[[:space:]]*)*([^[:space:]\"']*/)?kubectl([[:space:]]|$)"
while IFS= read -r segment; do
  [[ $segment =~ $call ]] || continue
  [[ $segment =~ kubectl[[:space:]]+config([[:space:]]|$) ]] && continue
  # A second --context, or --server, --cluster or --kubeconfig, would aim the call elsewhere.
  [[ $segment =~ --context.*--context|--(server|cluster|kubeconfig)([=[:space:]]|$) ]] ||
    [[ ! $segment =~ --context[=[:space:]]homelab-talos-dev([[:space:]]|$) ]] || continue
  echo "Run kubectl with --context homelab-talos-dev: agents use only the development cluster. Blocked: $segment" >&2
  exit 2
done < <(tr ';&|' '\n\n\n' <<<"$command")
