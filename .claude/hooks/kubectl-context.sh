#!/usr/bin/env bash
# Claude Code PreToolUse hook for Bash: every kubectl call an agent runs names --context homelab-talos-dev, so
# nothing reaches another cluster and k8s/dev/base is applied nowhere else. kubectl config is exempt.
# ponytail: splits the command on ; & | and newlines, so kubectl inside quotes or $(...) is judged by its segment.
set -euo pipefail

command=$(jq -r '.tool_input.command // ""')
# kubectl in command position: first in a segment after any VAR=value, sudo, exec, command or time, or in $( ) or ` `.
call='(^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*[[:space:]]+)*((sudo|exec|command|time|xargs)[[:space:]]+)?|[(`])kubectl[[:space:]]'
while IFS= read -r segment; do
  [[ $segment =~ $call ]] || continue
  [[ $segment =~ kubectl[[:space:]]+config([[:space:]]|$) ]] && continue
  [[ $segment =~ --context[=[:space:]]homelab-talos-dev([[:space:]]|$) ]] && continue
  echo "Run kubectl with --context homelab-talos-dev: agents use only the development cluster. Blocked: $segment" >&2
  exit 2
done < <(tr ';&|' '\n\n\n' <<<"$command")
