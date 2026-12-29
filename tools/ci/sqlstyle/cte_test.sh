#!/usr/bin/env bash
set -euo pipefail

export BUILD_WORKSPACE_DIRECTORY="$TEST_TMPDIR"
sql="$TEST_TMPDIR/services/tadoku-api/sql"
mkdir -p "$sql/contests"
printf 'contests: [contests]\nlanguages: [languages]\n' > "$sql/owners.yaml"
cat > "$sql/contests/q.sql" <<'SQL'
with recursive x as (select * from y), y as (select 1) select l.code from x join languages l on true;
with recursive y as (select 1), x as (select * from y) select l.code from x join languages l on true;
with recursive x as (select * from y), y as (select * from z), z as (select 1) select l.code from x join languages l on true;
with recursive x as (select * from y), y as (select id from contests) select l.code from x join languages l on true;
with recursive x as (select id from contests union select id from x) select l.code from x join languages l on true;
with recursive x as (select * from pg_catalog.pg_class), pg_class as (select 1) select l.code from x join languages l on true;
SQL

"$1" > "$TEST_TMPDIR/out" || [[ $? == 1 ]]
cat "$TEST_TMPDIR/out"
for line in 1 2 3; do
  grep -Fq "q.sql:$line: table-owner: this statement lists languages," "$TEST_TMPDIR/out"
done
grep -Fxq 'sqlstyle checked 1 files and found 3 problems' "$TEST_TMPDIR/out"
