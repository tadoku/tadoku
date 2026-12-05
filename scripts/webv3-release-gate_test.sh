#!/usr/bin/env bash
# Runs webv3-release-gate.sh verify against a stub kubectl: it writes tested_digest only when the suite passed
# and the development base stayed on the candidate. Run: scripts/webv3-release-gate_test.sh
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/webv3-release-gate.sh"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
candidate=sha256:$(printf '%064d' 1)
image=ghcr.io/tadoku/tadoku/frontend-webv3@$candidate

mkdir "$work/bin"
cat >"$work/bin/kubectl" <<EOF
#!/usr/bin/env bash
case "\$*" in
  *deployment*) echo '{"metadata": {"generation": 2}, "status": {"observedGeneration": 2, "updatedReplicas": 1,
    "readyReplicas": 1, "availableReplicas": 1, "replicas": 1}, "spec": {"replicas": 1,
    "template": {"spec": {"containers": [{"name": "frontend-webv3", "image": "$image"}]}}}}' ;;
  *pods*) echo '{"items": [{"metadata": {"uid": "a"}, "status": {"phase": "Running",
    "containerStatuses": [{"name": "frontend-webv3", "imageID": "$image"}]}}]}' ;;
esac
EOF
chmod +x "$work/bin/kubectl"

failures=0
# case <name> <pass|fail> <suite.json contents, or empty for none>
case_() {
  local name=$1 want=$2 suite=$3 evidence status=0
  evidence=$(mktemp -d "$work/evidence.XXXX")
  # The base before the suite is the stub's state, which verify records as base-after.json.
  PATH="$work/bin:$PATH" KUBECONFIG='' GITHUB_OUTPUT='' "$script" verify "$candidate" "$evidence" >/dev/null 2>&1 || true
  [[ -s $evidence/base-after.json ]] || { echo "FAIL: $name: the stub produced no base state"; failures=$((failures + 1)); return; }
  mv "$evidence/base-after.json" "$evidence/base-before.json"
  [[ -z $suite ]] || echo "$suite" >"$evidence/suite.json"
  PATH="$work/bin:$PATH" KUBECONFIG='' GITHUB_OUTPUT="$evidence/output" "$script" verify "$candidate" "$evidence" \
    >"$evidence/log" 2>&1 || status=$?
  # A pass exits 0 and writes the digest; a failure does neither.
  local exited=fail wrote=fail
  ((status == 0)) && exited=pass
  grep -qx "tested_digest=$candidate" "$evidence/output" 2>/dev/null && wrote=pass
  if [[ $exited != "$want" || $wrote != "$want" ]]; then
    echo "FAIL: $name: want $want, exit status $status, digest written: $wrote"
    cat "$evidence/log"
    failures=$((failures + 1))
  fi
}

case_ "passed suite" pass '{"passed": true}'
case_ "failed suite" fail '{"passed": false}'
case_ "no suite result" fail ''
case_ "unreadable suite result" fail 'not json'

((failures == 0)) && echo "webv3-release-gate verify: all cases pass"
exit $((failures > 0))
