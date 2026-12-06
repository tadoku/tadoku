#!/usr/bin/env bash
# Test for scripts/ops/identity-db-recovery. PlanetScale and psql are stand-ins in testdata/identity-db-recovery/bin.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tool=$root/scripts/ops/identity-db-recovery
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/scripts/ops/testdata/identity-db-recovery/bin:$PATH"
touch "$STUB/calls"

failures=0
check() {
  local name=$1
  shift
  if ! "$@" >>"${TEST_LOG:-/dev/null}" 2>&1; then
    echo "FAIL: $name"
    failures=$((failures + 1))
  fi
}
# says <text> <command...>: the command fails and its output names the reason.
says() {
  local out
  if out=$("${@:2}" 2>&1); then return 1; fi
  [[ $out == *"$1"* ]] || { echo "unexpected failure: $out"; return 1; }
}
helps() { "$tool" --help | grep -qi "$1"; }
db=(--org tadoku-org --database tadoku)
restore() { "$tool" --incident "$STUB/incident" restore "${db[@]}" --backup b1 "$@"; }
creates() { grep -cE 'branch create|role create' "$STUB/calls" || true; }

check "--help: fix forward by default" helps 'fix forward by default'
check "--help: the maintainer authorizes each reversal scope by name" helps 'reversal scope by name'
check "--help: without authorization only minimum containment" helps 'minimum containment'
check "--help: disposition is a separate decision the script never makes" helps 'never makes'

tables() { "$tool" scope | tr -s ' \n' '\n\n' | grep -E '^[a-z_]+$' | sort | tr '\n' ' '; }
expected=$( (grep -ioP '^create table \K[a-z_]+' "$root/services/tadoku-api/migrations/0052_identity_v2.up.sql"; printf '%s\n' users tenants tenant_overrides) | sort | tr '\n' ' ')
check "scope lists the 0052 identity tables plus users, tenants and tenant_overrides" test "$(tables)" = "$expected"

coverage() { "$tool" coverage "${db[@]}"; }
covers() { grep -q "$1" <<<"$(coverage)"; }
check "coverage finds the production branch from provider metadata" covers 'production branch: main'
check "coverage prints the backup schedule" covers 'schedule: .*12 hour'
check "coverage prints the retention" covers 'retention: 2 day'
check "coverage ignores a policy for development branches" bash -c '! "$0" coverage --org tadoku-org --database tadoku | grep -qE "1 week|1 day"' "$tool"
check "coverage prints the oldest backup" covers 'oldest backup: b0 2026-12-03T02:00:00Z'
check "coverage prints the latest recoverable point" covers 'latest recoverable point.*2026-12-04T02:10:00Z'
check "coverage prints the scope" covers 'tenant_overrides'
check "coverage needs the database" says '--database' "$tool" coverage --org tadoku-org
touch "$STUB/no-production"
check "coverage refuses without a production branch" says 'production branch' coverage
rm "$STUB/no-production"

: >"$STUB/calls"
check "restore without --approved-by refuses" says '--approved-by' restore --to-branch restored --execute
check "a refused restore called no provider" test "$(wc -l <"$STUB/calls")" = 0
check "restore over the production branch refuses" says 'production' restore --to-branch main --approved-by maintainer --execute
check "restore over an existing branch refuses" says 'exists' restore --to-branch dev --approved-by maintainer --execute
notice_first() { [[ $(restore --to-branch restored --approved-by maintainer 2>&1 | head -n1) == *'separately billed'* ]]; }
check "restore prints the cost notice first" notice_first
check "a dry-run restore prints the creates" bash -c '"$0" --incident "$1" restore --org o --database tadoku --backup b1 --to-branch restored --approved-by m 2>&1 | grep -q "dry run, would run: pscale branch create"' "$tool" "$STUB/dry"
check "a dry-run restore creates nothing" test "$(creates)" = 0
check "integrity before a restore refuses" says 'restore' "$tool" --incident "$STUB/incident" integrity

check "restore --execute restores to a new branch" restore --to-branch restored --approved-by maintainer --execute
check "restore created the branch from the backup" grep -q 'pscale branch create tadoku restored --restore b1' "$STUB/calls"
check "restore created a new role on the restored branch" grep -qE 'pscale role create tadoku restored [a-z0-9-]+ ' "$STUB/calls"
check "restore touched nothing on the production branch" bash -c '! grep -E "(create|delete|promote|demote|restore|reset).* main( |$)" "$0"' "$STUB/calls"
check "the role credential is private" test "$(stat -c %a "$STUB/incident/role.json")" = 600
check "restore recorded the approval" grep -q 'approved-by=maintainer' "$STUB/incident/approval"
check "the role password never reaches the output" bash -c '! "$0" --incident "$1" restore --org o --database tadoku --backup b1 --to-branch again --approved-by m --execute 2>&1 | grep -q stub-role-password' "$tool" "$STUB/again"
check "no command switches or removes a branch" bash -c '! grep -qE "pscale (branch|database) (promote|demote|delete|switch)|deploy-request" "$0"' "$tool"

check "integrity runs with the restore role" "$tool" --incident "$STUB/incident" integrity
check "integrity prints per-tenant aggregates" grep -q 'tadoku/prod.accounts.3' "$STUB/incident/integrity.tsv"
# Table names such as emails and access_tokens are removed first: the rule is about the columns selected.
sensitive() { sed -E "s/\b($("$tool" scope | paste -sd '|'))\b//g" "$STUB"/sql.* | grep -qiE 'email|hash|token|password'; }
no_sensitive() { ! sensitive; }
check "integrity selects no email, hash or token column" no_sensitive
check "integrity runs read-only" grep -q 'read only' "$STUB/incident/integrity.sql"
only_aggregates() { ! grep -iE '^\s*select' "$STUB/incident/integrity.sql" | grep -viE "^\s*select '[^']*', '[a-z_]+', count\(\*\), (max\([a-z_]+\)|null), (max\([a-z_]+\)|null) from [a-z_]+ where [a-z_]+ = '[^']*';$|select set_config\('tadoku.tenant'"; }
check "integrity runs only fixed aggregate queries" only_aggregates
[[ $failures -eq 0 ]] && echo "identity-db-recovery: all cases pass"
exit "$failures"
