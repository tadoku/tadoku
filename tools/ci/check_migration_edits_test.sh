#!/usr/bin/env bash
# Runs tools/ci/check_migration_edits.sh against throwaway repositories.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/check_migration_edits.sh"
failures=0
dir=services/tadoku-api/migrations

expect() {
  local want=$1 name=$2 change=$3 mode=${4:-committed} cwd=${5:-.}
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
    (cd "$repo/$cwd" && "$script" HEAD^1 HEAD >/dev/null 2>&1) || got=fail
  else
    (cd "$repo/$cwd" && "$script" HEAD >/dev/null 2>&1) || got=fail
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
expect fail "committed edit from a subdirectory" "echo '-- tweak' >>$dir/0001_a.up.sql" committed services
expect pass "untracked pair from a subdirectory" "pair 0002_b" worktree services
expect fail "deleted applied migration" "rm $dir/0001_a.down.sql"
expect fail "renamed applied migration" "git mv $dir/0001_a.up.sql $dir/0003_a.up.sql"
expect fail "applied pair moved unchanged to another directory" "mkdir -p old && git mv $dir/0001_a.up.sql $dir/0001_a.down.sql old/"
expect fail "applied pair renamed unchanged" "git mv $dir/0001_a.up.sql $dir/0001_x.up.sql && git mv $dir/0001_a.down.sql $dir/0001_x.down.sql"
expect fail "applied migration replaced by a symlink" "rm $dir/0001_a.down.sql && ln -s 0001_a.up.sql $dir/0001_a.down.sql"
expect pass "migrations README" "echo more >>$dir/README.md"
expect fail "uncommitted edit to an applied migration" "echo '-- tweak' >>$dir/0001_a.up.sql" worktree
expect fail "uncommitted deletion of an applied migration" "rm $dir/0001_a.down.sql" worktree
expect pass "untracked new migration pair" "pair 0002_b" worktree
expect fail "untracked new up migration without its down" "echo 'create table b ();' >$dir/0002_b.up.sql" worktree
expect fail "untracked migration skipping the next free number" "pair 0005_b" worktree

standalone() {
  local want=$1 name=$2 change=$3
  local repo got=pass
  repo=$(mktemp -d)
  git -C "$repo" init -q
  echo base >"$repo/README.md"
  git -C "$repo" config diff.renames true
  echo "create table b ();" >"$repo/create.sql"
  echo "drop table b;" >"$repo/drop.sql"
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
  (cd "$repo" && mkdir -p $dir && eval "$change")
  (cd "$repo" && "$(dirname "$script")/check_standalone_migrations.sh" HEAD >/dev/null 2>&1) || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: standalone migrations: $name: got $got, want $want"
    failures=$((failures + 1))
  fi
  rm -rf "$repo"
}

standalone pass "untracked migration alone" "echo 'create table b ();' >$dir/0002_b.up.sql"
standalone fail "files renamed into migrations" "git mv create.sql $dir/0001_b.up.sql && git mv drop.sql $dir/0001_b.down.sql"
standalone fail "non-ASCII migration with another change" "echo 'create table b ();' >$dir/0002_café.up.sql; echo more >>README.md"
standalone fail "untracked migration with another change" "echo 'create table b ();' >$dir/0002_b.up.sql; echo more >>README.md"

# Exercise the one approved seed edit against both a working tree and a PR commit.
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
(
  cd "$repo"
  git init -q
  git config user.email t@example.invalid
  git config user.name t
  mkdir -p "$dir"
  seed=$dir/0001_init.up.sql
  source_dir=$(dirname "$script")
  sed "/('ukr',/s/ai/a/" "$source_dir/../../$seed" >"$seed"
  touch "$dir/0001_init.down.sql"
  git add -A && git commit -qm base
  cp "$source_dir/../../$seed" "$seed"
  echo Ukrainian >golden.http
  "$script" HEAD
  "$source_dir/check_standalone_migrations.sh" HEAD
  git add -A && git commit -qm corrected
  "$script" HEAD^ HEAD
  "$source_dir/check_standalone_migrations.sh" HEAD^ HEAD
  echo 'select 1;' >>"$seed"
  if "$script" HEAD^ >/dev/null; then echo "FAIL: extra edit to initial seed"; exit 1; fi
  git restore "$seed"
  pair 0002_b
  if "$source_dir/check_standalone_migrations.sh" HEAD^ >/dev/null; then echo "FAIL: extra migration with seed"; exit 1; fi
)

[[ $failures -eq 0 ]] && echo "check_migration_edits: all cases pass"
exit "$failures"
