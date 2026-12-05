#!/usr/bin/env bash
# Runs tools/ci/check_migration_edits.sh against throwaway repositories.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/check_migration_edits.sh"
failures=0
dir=services/tadoku-api/migrations

expect() {
  local want=$1 name=$2 change=$3 mode=${4:-committed} move=${5:-}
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
    (cd "$repo" && MIGRATION_MOVE=$move "$script" HEAD^1 HEAD >/dev/null 2>&1) || got=fail
  else
    (cd "$repo" && MIGRATION_MOVE=$move "$script" HEAD >/dev/null 2>&1) || got=fail
  fi
  if [[ $got != "$want" ]]; then
    echo "FAIL: $name: got $got, want $want"
    failures=$((failures + 1))
  fi
  rm -rf "$repo"
}

pair() { echo 'select 1;' >"$dir/$1.up.sql" && echo 'select 1;' >"$dir/$1.down.sql"; }
export -f pair
export dir

expect pass "new migration pair" "pair 0002_b"
expect pass "two new migration pairs" "pair 0002_b && pair 0003_c"
expect fail "new up migration without its down" "echo 'create table b ();' >$dir/0002_b.up.sql"
expect fail "new down migration without its up" "echo 'drop table b;' >$dir/0002_b.down.sql"
expect fail "migration name without a four-digit number" "pair 002_b"
expect fail "migration name with a hyphen" "pair 0002_add-b"
expect fail "migration name with capitals" "pair 0002_AddB"
expect fail "duplicate migration number" "pair 0002_b && pair 0002_c"
expect fail "new number reuses an applied number" "pair 0001_b"
expect fail "new number skips the next free number" "pair 0003_b"
expect fail "edited applied migration" "echo '-- tweak' >>$dir/0001_a.up.sql"
expect fail "deleted applied migration" "rm $dir/0001_a.down.sql"
expect fail "renamed applied migration" "git mv $dir/0001_a.up.sql $dir/0003_a.up.sql"
expect fail "applied migration replaced by a symlink" "rm $dir/0001_a.down.sql && ln -s 0001_a.up.sql $dir/0001_a.down.sql"
expect pass "migrations README" "echo more >>$dir/README.md"
expect fail "uncommitted edit to an applied migration" "echo '-- tweak' >>$dir/0001_a.up.sql" worktree
expect fail "uncommitted deletion of an applied migration" "rm $dir/0001_a.down.sql" worktree
expect pass "untracked new migration pair" "pair 0002_b" worktree
expect fail "untracked new up migration without its down" "echo 'create table b ();' >$dir/0002_b.up.sql" worktree
expect fail "untracked migration skipping the next free number" "pair 0005_b" worktree

expect pass "migration-move: unchanged move to another directory" "mkdir -p old && git mv $dir/0001_a.up.sql $dir/0001_a.down.sql old/" committed true
expect pass "migration-move: unchanged rename" "git mv $dir/0001_a.up.sql $dir/0001_x.up.sql && git mv $dir/0001_a.down.sql $dir/0001_x.down.sql" committed true
expect fail "migration-move: move with another change" "mkdir -p old && git mv $dir/0001_a.up.sql $dir/0001_a.down.sql old/ && echo x >runtime.go" committed true
expect fail "migration-move: moves only the up half of a pair" "mkdir -p old && git mv $dir/0001_a.up.sql old/" committed true
expect fail "migration-move: moves halves of a pair to different directories" "mkdir -p old/a old/b && git mv $dir/0001_a.up.sql old/a/ && git mv $dir/0001_a.down.sql old/b/" committed true
expect fail "migration-move: moves a pair in from outside migrations" "mkdir -p sql && echo 'select 2;' >sql/b.up.sql && echo 'select 3;' >sql/b.down.sql && git add -A && git -c user.name=t -c user.email=t@example.invalid commit -qm sql && git mv sql/b.up.sql $dir/0099_b.up.sql && git mv sql/b.down.sql $dir/0099_b.down.sql" committed true
expect fail "migration-move: moves a pair under two stems" "mkdir -p old && git mv $dir/0001_a.up.sql old/0001_a.up.sql && git mv $dir/0001_a.down.sql old/0001_b.down.sql" committed true
expect fail "migration-move: swaps up and down" "mkdir -p old && git mv $dir/0001_a.up.sql old/0001_a.down.sql && git mv $dir/0001_a.down.sql old/0001_a.up.sql" committed true
expect fail "migration-move: drops the down suffix" "mkdir -p old && git mv $dir/0001_a.up.sql old/0001_a.up.sql && git mv $dir/0001_a.down.sql old/0001_a" committed true
expect fail "migration-move: renumbers a pair" "git mv $dir/0001_a.up.sql $dir/0009_a.up.sql && git mv $dir/0001_a.down.sql $dir/0009_a.down.sql" committed true
expect fail "migration-move: renames halves of a pair apart" "git mv $dir/0001_a.up.sql $dir/0001_x.up.sql" committed true
expect fail "migration-move: move with an edit" "mkdir -p old && git mv $dir/0001_a.up.sql old/ && echo '-- tweak' >>old/0001_a.up.sql" committed true
expect fail "migration-move: edit in place" "echo '-- tweak' >>$dir/0001_a.up.sql" committed true
expect fail "migration-move: deletion" "rm $dir/0001_a.down.sql" committed true
expect fail "migration-move: uncommitted edit" "echo '-- tweak' >>$dir/0001_a.up.sql" worktree true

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
