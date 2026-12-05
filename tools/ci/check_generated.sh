#!/usr/bin/env bash
# Usage: tools/ci/check_generated.sh <generator command> <path>...
# Runs the generator and fails when it changed or added files under the paths: the checkout's generated output,
# committed or not, must be what the generator produces. Review and commit the regenerated files, then rerun.
set -euo pipefail

generator=$1
shift
snapshot() { git ls-files -mo --exclude-standard -- "$@" | sort | { xargs -r sha256sum 2>/dev/null || true; }; git status --porcelain --untracked-files=all -- "$@"; }
before=$(snapshot "$@")
bash -c "$generator"
after=$(snapshot "$@")
[[ $before == "$after" ]] && exit 0
echo "::error::$generator changed its output; review and commit these files, then run the check again:"
diff <(echo "$before") <(echo "$after") | sed -n 's/^> //p' | awk '{print "  " $NF}' | sort -u
exit 1
