#!/usr/bin/env bash
# Runs tools/ci/pr_branch_authorize.sh against fixture events with a stand-in gh (testdata/pr_branch_authorize),
# and checks that .github/workflows/pr-branch.yaml inlines it byte for byte.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
script=$root/tools/ci/pr_branch_authorize.sh
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/tools/ci/testdata/pr_branch_authorize/bin:$PATH"
sha=0123456789abcdef0123456789abcdef01234567
failures=0
fail() { echo "FAIL: $*"; failures=$((failures + 1)); }

inlined() {
  python3 -c 'import sys, yaml; sys.stdout.write(yaml.safe_load(open(sys.argv[1]))["jobs"]["authorize"]["steps"][0]["run"])' \
    "$root/.github/workflows/pr-branch.yaml"
}
cmp -s <(inlined) "$script" || fail "the authorize step's run: script is not byte-identical to tools/ci/pr_branch_authorize.sh"

update_pull() {
  jq "$1" "$STUB/pull.json" >"$STUB/updated.json" && mv "$STUB/updated.json" "$STUB/pull.json"
}

# expect <name> <action> <label removed: yes|no> [VAR=value ...] [-- <setup command>]: runs one event.
expect() {
  local name=$1 want=$2 removed=$3 setup='' got
  shift 3
  local vars=()
  while (($#)) && [[ $1 != -- ]]; do vars+=("$1"); shift; done
  [[ ${1:-} == -- ]] && setup=$2
  rm -rf "$STUB"/* && mkdir -p "$STUB/roles" && touch "$STUB/calls" "$STUB/output"
  for user in alice bob gh-actor; do echo maintain >"$STUB/roles/$user"; done
  echo '[{"filename": "frontend/a.ts"}, {"filename": "README.md"}]' >"$STUB/files.json"
  jq -n --arg sha "$sha" '{head: {sha: $sha}, changed_files: 2, state: "open", labels: [{name: "deploy"}]}' >"$STUB/pull.json"
  eval "$setup"
  env -i PATH="$PATH" STUB="$STUB" HOME="$HOME" GITHUB_OUTPUT="$STUB/output" GITHUB_SERVER_URL=https://github.com GITHUB_RUN_ID=1 \
    GH_TOKEN=t REPO=tadoku/tadoku ACTION=labeled LABEL=deploy LABELS='["deploy"]' PR=7 PR_STATE=open PR_AUTHOR=alice \
    HEAD_REPO=tadoku/tadoku HEAD_SHA=$sha SENDER=bob TRIGGERING_ACTOR=gh-actor EXECUTE=true "${vars[@]}" \
    bash --noprofile --norc -eo pipefail "$script" >"$STUB/log" 2>&1 || { fail "$name: exited non-zero: $(cat "$STUB/log")"; return; }
  got=$(sed -n 's/^action=//p' "$STUB/output")
  [[ $got == "$want" ]] || fail "$name: action $got, want $want ($(sed -n 's/^reason=//p' "$STUB/output"))"
  if grep -q 'DELETE repos/tadoku/tadoku/issues/7/labels/deploy' "$STUB/calls"; then got=yes; else got=no; fi
  if [[ $want == none && $removed == no ]] && grep -qE -- '-X (POST|PATCH)' "$STUB/calls"; then
    fail "$name: wrote a comment"
  fi
  [[ $got == "$removed" ]] || fail "$name: label removed $got, want $removed"
}

expect "eligible same-repository pull request" deploy no
grep -q 'Production branch: deploying' "$STUB/calls" || fail "deploy did not report deploying"
expect "deploy writes the head SHA" deploy no -- ':'
grep -qx "sha=$sha" "$STUB/output" || fail "deploy did not output the head SHA"
expect "another label" none no LABEL=bug
expect "a run without EXECUTE=true removes no label" none no HEAD_REPO=someone/tadoku EXECUTE=
grep -qE -- '-X (POST|PATCH|DELETE)' "$STUB/calls" && fail "a run without EXECUTE=true wrote to GitHub: $(cat "$STUB/calls")"
grep -q 'would run' "$STUB/log" || fail "a run without EXECUTE=true did not print the writes it skipped"
expect "fork" none yes HEAD_REPO=someone/tadoku
expect "closed pull request" none yes PR_STATE=closed
expect "malformed head SHA" none yes HEAD_SHA=abc
expect "ineligible author" none yes PR_AUTHOR=mallory
expect "author with the write role" none yes -- 'echo write >"$STUB/roles/alice"'
expect "ineligible sender" none yes SENDER=mallory
expect "ineligible triggering actor" none yes TRIGGERING_ACTOR=mallory
expect "a bot actor without a role" none yes 'TRIGGERING_ACTOR=dependabot[bot]'
expect "migration change" none yes -- 'echo "[{\"filename\": \"services/tadoku-api/migrations/0099_x.up.sql\"}, {\"filename\": \"a\"}]" >"$STUB/files.json"'
expect "migration renamed away" none yes -- 'echo "[{\"filename\": \"x.sql\", \"previous_filename\": \"services/tadoku-api/migrations/0001.up.sql\"}, {\"filename\": \"a\"}]" >"$STUB/files.json"'
expect "files cannot be listed" none yes -- 'rm "$STUB/files.json"'
expect "pull request cannot be read" none yes -- 'rm "$STUB/pull.json"'
expect "incomplete change set" none yes -- 'update_pull ".changed_files = 3"'
expect "no file count" none yes -- 'update_pull "del(.changed_files)"'
expect "more files than the API lists" none yes -- 'update_pull ".changed_files = 3001"'
grep -q 'more than the 3000' "$STUB/output" || fail "more files than the API lists: wrong reason"
expect "superseded head" none no -- 'update_pull ".head.sha = \"fedcba9876543210fedcba9876543210fedcba98\""'
expect "rerun after label removal" none no -- 'update_pull ".labels = []"'
expect "rerun after closure" none no -- 'update_pull ".state = \"closed\""'
expect "refused push to a deployed branch tears down" teardown yes ACTION=synchronize PR_AUTHOR=mallory
expect "refused push from a fork does not tear down" none yes ACTION=synchronize HEAD_REPO=someone/tadoku
expect "label removed" teardown no ACTION=unlabeled
expect "closed with the label" teardown no ACTION=closed PR_STATE=closed
expect "push without the label" none no ACTION=synchronize LABELS='[]'

[[ $failures -eq 0 ]] && echo "pr_branch_authorize: all cases pass"
exit "$failures"
