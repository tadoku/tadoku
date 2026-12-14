#!/usr/bin/env bash
# Claude Code PreToolUse hook for Bash: keeps agents' kubectl on Tadoku's development namespaces of the shared
# homelab production cluster. The rules and their limits are in kubectl_context.py beside this file.
exec python3 "$(dirname "${BASH_SOURCE[0]}")/kubectl_context.py"
