#!/usr/bin/env bash
# Runs tools/ci/check_migrations_deployed.sh against throwaway repositories with a stand-in image listing,
# then lists the real production migrations image.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
failures=0
dir=services/tadoku-api/migrations

expect() {
  local want=$1 name=$2 deployed=$3 change=$4
  local repo tools got=pass
  repo=$(mktemp -d)
  tools=$(mktemp -d)
  cp "$here/check_migrations_deployed.sh" "$tools/"
  printf '#!/bin/sh\nprintf "%%s\\n" %s\n' "$deployed" >"$tools/image_migrations.sh"
  chmod +x "$tools/image_migrations.sh"
  git -C "$repo" init -q
  mkdir -p "$repo/$dir" "$repo/services/tadoku-api/app" "$repo/services/tadoku-api/sql" "$repo/services/tadoku-api/generated/sqlc"
  for f in 0001_a.up.sql 0001_a.down.sql 0002_b.up.sql 0002_b.down.sql; do echo 'select 1;' >"$repo/$dir/$f"; done
  echo 'package app' >"$repo/services/tadoku-api/app/app.go"
  echo 'version: 2' >"$repo/services/tadoku-api/sqlc.yaml"
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
  (cd "$repo" && eval "$change")
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm change
  (cd "$repo" && "$tools/check_migrations_deployed.sh" HEAD^1 HEAD >/dev/null 2>&1) || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: $name: got $got, want $want"
    failures=$((failures + 1))
  fi
  rm -rf "$repo" "$tools"
}

both='0001_a.up.sql 0001_a.down.sql 0002_b.up.sql 0002_b.down.sql'
first='0001_a.up.sql 0001_a.down.sql'
expect pass "query change after its migration deployed" "$both" "echo 'select 1;' >services/tadoku-api/sql/q.sql"
expect fail "query change before the base's migration deployed" "$first" "echo 'select 1;' >services/tadoku-api/sql/q.sql"
expect fail "generated sqlc change before the base's migration deployed" "$first" "echo 'package sqlc' >services/tadoku-api/generated/sqlc/q.go"
expect fail "sqlc.yaml change before the base's migration deployed" "$first" "echo 'version: 2' >>services/tadoku-api/sqlc.yaml"
expect fail "large query change before the base's migration deployed" "$first" "for i in \$(seq 3000); do echo 'select 1;' >services/tadoku-api/sql/f\$i.sql; done"
expect pass "API code change that reads no schema before deploy" "$first" "echo '// x' >>services/tadoku-api/app/app.go"
expect pass "migration-only change before deploy" "$first" "echo 'select 1;' >$dir/0003_c.up.sql"
expect pass "change outside the API before deploy" "$first" "echo x >README.md"
expect fail "image listing fails" "" "echo 'select 1;' >services/tadoku-api/sql/q.sql; printf '#!/bin/sh\nexit 1\n' >\"\$tools/image_migrations.sh\""

repo=$(mktemp -d)
git -C "$repo" init -q
if (cd "$repo" && "$here/check_migrations_deployed.sh" no-such-ref HEAD >/dev/null 2>&1); then
  echo "FAIL: an unknown base passes"
  failures=$((failures + 1))
fi
rm -rf "$repo"

if ! "$here/image_migrations.sh" ghcr.io/tadoku/tadoku/tadoku-api-migrations:prod | grep -qx '0001_.*\.up\.sql'; then
  echo "FAIL: image_migrations.sh does not list 0001 in the production migrations image"
  failures=$((failures + 1))
fi

[[ $failures -eq 0 ]] && echo "check_migrations_deployed: all cases pass"
exit "$failures"
