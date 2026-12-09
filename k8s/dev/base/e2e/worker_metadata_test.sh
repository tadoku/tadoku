#!/usr/bin/env bash
# Validates DevCLI worker and email metadata emitted by Bazel's dev_deployable rules.
set -euo pipefail

# --- begin runfiles.bash initialization v3 ---
f=bazel_tools/tools/bash/runfiles/runfiles.bash
source "${RUNFILES_DIR:-/dev/null}/$f" 2>/dev/null ||
  source "$(grep -sm1 "^$f " "${RUNFILES_MANIFEST_FILE:-/dev/null}" | cut -f2- -d' ')" 2>/dev/null ||
  source "$0.runfiles/$f" 2>/dev/null ||
  source "$(grep -sm1 "^$f " "$0.runfiles_manifest" | cut -f2- -d' ')" 2>/dev/null ||
  source "$(grep -sm1 "^$f " "$0.exe.runfiles_manifest" | cut -f2- -d' ')" 2>/dev/null ||
  { echo >&2 "ERROR: cannot find $f"; exit 1; }
# --- end runfiles.bash initialization v3 ---

mode=$1
shift
resolved=()
for path in "$@"; do
  resolved+=("$(rlocation "$path")")
done

python3 - "$mode" "${resolved[@]}" <<'PY'
import json
import sys

mode = sys.argv[1]
forbidden_route_keys = ("publicPath", "internalHost", "publicProxy", "baseService", "servicePort")

if mode == "api":
    api = json.load(open(sys.argv[2]))
    worker = json.load(open(sys.argv[3]))
    assert api.get("selectionGroup") == "tadoku-api", "API is not in tadoku-api selectionGroup"
    assert worker.get("selectionGroup") == "tadoku-api", "Worker is not in tadoku-api selectionGroup"
    assert worker.get("kind") == "worker", "Worker kind must be worker"
    assert worker.get("imageTarget") == "//services/tadoku-api/cmd/tadoku-worker:cli_image"
    assert worker.get("pushTarget") == "//services/tadoku-api/cmd/tadoku-worker:cli_push"
    assert worker.get("workloadTemplate") == ".dev/tadoku-worker.yaml"
    assert not any(k in worker for k in forbidden_route_keys), "Worker metadata must not request a route or Service"
elif mode == "email":
    email = json.load(open(sys.argv[2]))
    assert email.get("kind") == "worker"
    assert email.get("namespace") == "tdk-dev-tadoku-email"
    assert email.get("port") == 8080
    assert email.get("readinessPath") == "/healthz"
    assert email.get("pushTarget") == "//services/tadoku-email:cli_push"
    assert email.get("buildTarget") == "//services/tadoku-email:image_cli_launcher"
    assert email.get("workloadTemplate") == ".dev/tadoku-email.yaml"
    assert not any(k in email for k in ("selectionGroup", "release", "sourceRoots", *forbidden_route_keys))
else:
    raise SystemExit(f"unknown mode: {mode}")
PY
