#!/usr/bin/env bash
# Runs tools/ci/check_migration_edits.sh against throwaway repositories.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/check_migration_edits.sh"
failures=0
dir=services/tadoku-api/migrations

expect() {
  local want=$1 name=$2 change=$3 mode=${4:-committed}
  local repo got=pass
  repo=$(mktemp -d)
  git -C "$repo" init -q
  mkdir -p "$repo/$dir"
  echo 'create table a ();' >"$repo/$dir/0001_a.up.sql"
  echo 'drop table a;' >"$repo/$dir/0001_a.down.sql"
  echo '# Migrations' >"$repo/$dir/README.md"
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
  (cd "$repo" && eval "$change")
  if [[ $mode == committed ]]; then
    git -C "$repo" add -A
    git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm change
    (cd "$repo" && "$script" HEAD^1 HEAD >/dev/null 2>&1) || got=fail
  else
    (cd "$repo" && "$script" HEAD >/dev/null 2>&1) || got=fail
  fi
  if [[ $got != "$want" ]]; then
    echo "FAIL: $name: got $got, want $want"
    failures=$((failures + 1))
  fi
  rm -rf "$repo"
}

expect pass "new migration" "echo 'create table b ();' >$dir/0002_b.up.sql"
expect fail "edited applied migration" "echo '-- tweak' >>$dir/0001_a.up.sql"
expect fail "deleted applied migration" "rm $dir/0001_a.down.sql"
expect fail "renamed applied migration" "git mv $dir/0001_a.up.sql $dir/0003_a.up.sql"
expect fail "applied migration replaced by a symlink" "rm $dir/0001_a.down.sql && ln -s 0001_a.up.sql $dir/0001_a.down.sql"
expect pass "migrations README" "echo more >>$dir/README.md"
expect fail "uncommitted edit to an applied migration" "echo '-- tweak' >>$dir/0001_a.up.sql" worktree
expect fail "uncommitted deletion of an applied migration" "rm $dir/0001_a.down.sql" worktree
expect pass "untracked new migration" "echo 'create table b ();' >$dir/0002_b.up.sql" worktree

standalone() {
  local want=$1 name=$2 change=$3
  local repo got=pass
  repo=$(mktemp -d)
  git -C "$repo" init -q
  echo base >"$repo/README.md"
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
  (cd "$repo" && mkdir -p $dir && eval "$change")
  (cd "$repo" && MIGRATION_MOVE= "$(dirname "$script")/check_standalone_migrations.sh" HEAD >/dev/null 2>&1) || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: standalone migrations: $name: got $got, want $want"
    failures=$((failures + 1))
  fi
  rm -rf "$repo"
}

standalone pass "untracked migration alone" "echo 'create table b ();' >$dir/0002_b.up.sql"
standalone fail "non-ASCII migration with another change" "echo 'create table b ();' >$dir/0002_café.up.sql; echo more >>README.md"
standalone fail "untracked migration with another change" "echo 'create table b ();' >$dir/0002_b.up.sql; echo more >>README.md"

[[ $failures -eq 0 ]] && echo "check_migration_edits: all cases pass"
exit "$failures"
