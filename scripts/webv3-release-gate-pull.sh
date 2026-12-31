#!/usr/bin/env bash
set -euo pipefail

if output=$(docker pull "$1" 2>&1); then
  echo "$output"
else
  echo "$output" >&2
  # In #3725 GHCR served this same digest 69 seconds after reporting it missing.
  [[ $output == *"$1: not found" ]] || exit 1
  sleep 70
  docker pull "$1"
fi
