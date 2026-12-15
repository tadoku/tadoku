# Schema assessment, review and lock checks for scripts/ops/migration-incident, which sources this file.

# normalized <dump>: a pg_dump --schema-only file without comments, settings, blank and session-specific lines.
# Migrations manage privileges only for PUBLIC (such as 0050's revoke execute); grants to roles and default
# privileges belong to each environment's infrastructure, so only PUBLIC's are compared.
# Production's grants hook (tadoku-argocd) publishes whole tables in schema data to tadoku_replica with the default
# options, so exactly those lines are dropped; any other publication, option, schema, row filter or column list stays.
# PostgreSQL 18 names a column's not-null constraint after the table at creation and keeps that name through a
# rename, while 17 has no name to dump. So only on a column line of CREATE TABLE, and only when the not-null ends the
# line, the name is dropped: nullability is still compared, and every other named not-null keeps its name.
normalized() {
  LC_ALL=C awk -v q="'" '
    /^(--|SET |SELECT pg_catalog\.set_config|\\(un)?restrict |[[:space:]]*$)/ { next }
    /^(GRANT|REVOKE|ALTER DEFAULT PRIVILEGES) / && !/ (TO|FROM) PUBLIC;$/ { next }
    $0 == "CREATE PUBLICATION tadoku_replica WITH (publish = " q "insert, update, delete, truncate" q ");" { next }
    /^ALTER PUBLICATION tadoku_replica ADD TABLE ONLY (data|public)\.[a-z_][a-z0-9_]*;$/ { next }
    /^[^ ]/ { table = /^CREATE (UNLOGGED )?TABLE / }
    table && /^    / && !/^    CONSTRAINT / && match($0, / CONSTRAINT [a-z_][a-z0-9_]* NOT NULL,?$/) {
      $0 = substr($0, 1, RSTART - 1) " NOT NULL" (/,$/ ? "," : "")
    }
    { print }' "$1"
}

# schema_hash <dump>: the hash of a normalized dump, which the assessment records and force compares.
schema_hash() { normalized "$1" | sha256sum | cut -d' ' -f1; }

# scratch_url <database>: the --scratch-url server's URL for another database on it.
scratch_url() {
  local base=${scratch%%\?*} query=''
  [[ $scratch != *\?* ]] || query=?${scratch#*\?}
  echo "${base%/*}/$1$query"
}

# build_schema <name> <max version>: applies the failed image's up migrations up to the version to a new scratch
# database whose search_path is the migrator's schema, as production's is, and dumps its schema to $src/<name>.sql.
build_schema() {
  local db=assess_$(cat "$dir/id")_$1 files=() file number schema
  schema=$(migration_schema)
  for file in "$src"/migrations/*.up.sql; do
    number=$(basename "$file")
    ((10#${number%%_*} <= $2)) && files+=("/work/migrations/$(basename "$file")")
  done
  read_ docker run --rm --network host "$psql_image" psql -X -q -v ON_ERROR_STOP=1 "$scratch" \
    -c "drop database if exists \"$db\"" -c "create database \"$db\"" -c "alter database \"$db\" set search_path = \"$schema\"" >/dev/null
  read_ docker run --rm --network host "$psql_image" psql -X -q -v ON_ERROR_STOP=1 "$(scratch_url "$db")" \
    -c "create schema if not exists \"$schema\"" >/dev/null
  read_ docker run --rm --network host -v "$src:/work:ro" -e URL="$(scratch_url "$db")" -e PGOPTIONS='-c client_min_messages=warning' "$psql_image" \
    sh -ec 'for f; do psql -X -q -v ON_ERROR_STOP=1 -d "$URL" -f "$f" >/dev/null; done' sh "${files[@]}" ||
    die "migrations up to $2 do not apply to an empty database; see $dir/commands.log"
  read_ docker run --rm --network host "$psql_image" pg_dump --schema-only --no-owner \
    --exclude-table=schema_migrations -d "$(scratch_url "$db")" >"$src/$1.sql"
  read_ docker run --rm --network host "$psql_image" psql -X -q "$scratch" -c "drop database \"$db\"" >/dev/null
}

assess() {
  require_collected
  require_contained
  scratch=${opt[scratch-url]:-${TADOKU_TEST_POSTGRES_URL:-}}
  [[ -n $scratch ]] || die "assess needs --scratch-url <url> of a disposable PostgreSQL 17 or 18 on this machine, such as eval \"\$(tools/test-services.sh up)\" provides as TADOKU_TEST_POSTGRES_URL"
  [[ $scratch =~ ^postgres(ql)?://([^@/]*@)?(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?(/|$) ]] ||
    die "the scratch server must be on this machine (127.0.0.1, localhost or [::1]); assess drops databases there"
  [[ ${BASH_REMATCH[0]} == */ && ${scratch:${#BASH_REMATCH[0]}} =~ ^[^/?]+(\?|$) ]] ||
    die "the scratch URL must name a database, such as postgresql://postgres@127.0.0.1:5432/postgres"
  [[ $scratch != *\?* || ${scratch#*\?} =~ ^sslmode=[a-z-]+$ ]] ||
    die "the scratch URL may carry only sslmode: other options (host, hostaddr, service) can point it elsewhere"
  if ! $execute; then
    echo "dry run, would dump the database schema with a Job and compare it with migrations built on the scratch server" >&2
    return 0
  fi
  rm -f "$dir/assessment"
  checked_inspect
  [[ $(cat "$last_log") =~ version=([0-9]+)\ dirty=true ]] || die "inspect does not show a dirty version; nothing to assess"
  local version=${BASH_REMATCH[1]} previous=-1 file number image id state targets
  run_job schema
  cp "$last_log" "$dir/schema-actual.sql"
  src=$dir/assess-$version
  image=$(cat "$dir/image.txt")
  rm -rf "$src" && mkdir -p "$src/migrations"
  id=$(read_ docker create --platform linux/amd64 "$image" /migrate) || die "cannot create a container from $image"
  read_ docker cp "$id:/migrations/." "$src/migrations/" >/dev/null || { docker rm "$id" >/dev/null; die "cannot copy /migrations from $image"; }
  read_ docker rm "$id" >/dev/null
  [[ -f $(compgen -G "$src/migrations/$(printf '%04d' "$version")_*.up.sql" | head -n1) ]] || die "$image has no migration $version"
  for file in "$src"/migrations/*.up.sql; do
    number=$(basename "$file")
    number=$((10#${number%%_*}))
    ((number < version && number > previous)) && previous=$number
  done
  build_schema "$version" "$version"
  build_schema "$previous" "$previous"
  diff <(normalized "$src/$version.sql") <(normalized "$dir/schema-actual.sql") >"$src/vs-$version.diff" && local at=true || local at=false
  diff <(normalized "$src/$previous.sql") <(normalized "$dir/schema-actual.sql") >"$src/vs-$previous.diff" && local before=true || local before=false
  case $at/$before in
    true/true) state=schema-unchanged targets="$version $previous" ;;
    true/false) state=completed targets=$version ;;
    false/true) state=rolled-back targets=$previous ;;
    *) state=uncertain targets='' ;;
  esac
  printf 'version=%s previous=%s state=%s targets=%s schema=%s\n' "$version" "$previous" "$state" "${targets// /,}" \
    "$(schema_hash "$dir/schema-actual.sql")" | tee "$dir/assessment"
  case $state in
    completed) echo "The schema matches $version: verify every intended data effect of migration $version, then force $version." >&2 ;;
    rolled-back) echo "The schema matches $previous, the version before $version: check no data effect of $version remains, then force $previous." >&2 ;;
    schema-unchanged) echo "Migration $version changes no schema; decide from its data effects whether it completed, then force $version or $previous." >&2 ;;
    *) echo "The schema matches neither $version nor $previous; see $src/vs-*.diff. Repair it with reviewed SQL and assess again, or restore from backup or PITR. Never force it." >&2 ;;
  esac
}

# require_assessment <expected version> <target version>: force only to a version the latest assessment matched.
require_assessment() {
  [[ -f $dir/assessment ]] || die "force needs an assessment of the physical schema: run assess --execute (again after every repair)"
  local line
  line=$(cat "$dir/assessment")
  [[ $line =~ version=([0-9]+)\ previous=(-?[0-9]+)\ state=([a-z-]+)\ targets=([0-9,-]*) ]] || die "unreadable $dir/assessment"
  [[ ${BASH_REMATCH[1]} == "$1" ]] || die "the assessment is of version ${BASH_REMATCH[1]}, not $1; assess again"
  [[ ${BASH_REMATCH[3]} != uncertain ]] || die "the assessment found the physical state uncertain: restore from backup or PITR; never force it"
  [[ ,${BASH_REMATCH[4]}, == *,"$2",* ]] || die "the assessment (${BASH_REMATCH[3]}) allows target ${BASH_REMATCH[4]//,/ or }, not $2"
}

# assessed_schema_unchanged: dumps the schema again and refuses when it differs from the assessed one.
assessed_schema_unchanged() {
  run_job schema
  $execute || return 0
  [[ $(cat "$dir/assessment") == *" schema=$(schema_hash "$last_log")" ]] ||
    die "the schema changed since the assessment; assess again before force (see $last_log)"
}

# reviewed <what>: records --reviewed-by with what the reviewer approved.
reviewed() {
  need reviewed-by
  $execute || return 0
  printf '%s reviewed-by=%s command=%s %s\n' "$(date -u +%FT%TZ)" "${opt[reviewed-by]}" "$command" "$1" >>"$dir/reviews.log"
}

# no_migration_lock: refuses while another session holds golang-migrate's advisory lock on the database.
no_migration_lock() {
  local schema
  schema=$(migration_schema)
  run_job locks
  $execute || return 0
  grep -qx "migration-lock-schema=$schema" "$last_log" ||
    die "the lock check's session is not in the migrator's schema $schema, so it cannot see the migrator's lock; stop and check the search_path (see $last_log)"
  grep -qx 'migration-lock-holders=0' "$last_log" ||
    die "another migration or recovery process holds the migration lock; stop it first (see $last_log)"
}

# checked_inspect: runs inspect, leaving its log in $last_log, only in the migrator's established schema.
# golang-migrate creates schema_migrations in current_schema() when it is missing there, so the read-only metadata
# Job establishes the schema first.
checked_inspect() {
  run_job metadata
  schema_check
  run_job inspect
  cross_check
}

# schema_check: the latest metadata Job must find schema_migrations in its session's current_schema(), where
# golang-migrate looks, and that schema must be the one recorded for the incident.
schema_check() {
  $execute || return 0
  local schema
  grep -qxE 'migration-schema=[a-z_][a-z0-9_]*' "$last_log" ||
    die "cannot establish the migrator's schema: golang-migrate uses current_schema(), and in the migrator's session schema_migrations does not resolve there (see $last_log); stop and check the search_path"
  schema=$(grep -xE 'migration-schema=[a-z_][a-z0-9_]*' "$last_log" | tail -n1 | cut -d= -f2)
  [[ ! -s $dir/migration-schema || $(cat "$dir/migration-schema") == "$schema" ]] ||
    die "the migrator's schema changed from $(cat "$dir/migration-schema") to $schema during the incident; stop and check the search_path"
  echo "$schema" >"$dir/migration-schema"
}

# cross_check: inspect and a direct read of schema_migrations must agree.
cross_check() {
  $execute || return 0
  local inspect metadata row
  inspect=$(find "$dir" -name '*-inspect.log' | sort | tail -n1)
  metadata=$(find "$dir" -name '*-metadata.log' | sort | tail -n1)
  row=$(grep -oE '^ *[0-9]+ \| [tf]$' "$metadata" | tail -n1 | tr -d ' ') || true
  [[ -n $row ]] && row="version=${row%|*} dirty=$([[ ${row#*|} == t ]] && echo true || echo false)" || row='version=nil dirty=false'
  grep -qx "$row" "$inspect" || die "inspect ($(cat "$inspect")) and schema_migrations ($row) disagree; stop and check the database URL, search_path and migration table configuration"
}

# migration_schema: the migrator's schema, which the latest cross-check established.
migration_schema() {
  [[ -s $dir/migration-schema ]] || die "cannot establish the migrator's schema: no cross-check has recorded it; run inspect --execute"
  cat "$dir/migration-schema"
}
