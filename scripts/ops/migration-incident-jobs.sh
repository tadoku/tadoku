# Evidence and recovery Job helpers for scripts/ops/migration-incident, which sources this file.

# save <file> <command...> writes the command's output to <dir>/<file> only if it succeeds, so a rerun never
# replaces evidence with an empty file.
save() {
  local file=$dir/$1
  shift
  "$@" >"$file.new" || { rm -f "$file.new"; return 1; }
  mv "$file.new" "$file"
}

keep_sql() {
  [[ -f $2 ]] || die "no such file $2"
  local sum
  sum=$(sha256sum "$2" | cut -d' ' -f1)
  cp "$2" "$dir/$1-$sum.sql"
  echo "$sum  $2" >>"$dir/$1.sha256"
  incident_sql=$(cat "$2")
}

render_job() {
  local image=${opt[image]:-$(cat "$dir/image.txt" 2>/dev/null || true)} script=''
  [[ -f $dir/job.json ]] || die "no $dir/job.json; run collect first"
  [[ $image =~ @sha256:[0-9a-f]{64}$ ]] || die "the image must be pinned by digest: ${image:-none}"
  case $1 in
    repair | check) [[ -n ${incident_sql:-} ]] || die "render-job $1 needs --$([[ $1 == repair ]] && echo sql || echo check-sql)" ;;&
    inspect | migrate) ;;
    force) need expected-version target-version confirm-target-version ;;
    metadata) script="psql -X -v ON_ERROR_STOP=1 \${POSTGRES_URL:+\"\$POSTGRES_URL\"} -c \"select current_database() as database, pg_get_userbyid(datdba) as owner, shobj_description(oid, 'pg_database') as marker from pg_database where datname = current_database()\" -c 'select version, dirty from schema_migrations'" ;;
    check) script="{ echo 'set transaction read only;'; printf '%s\\n' \"\$INCIDENT_SQL\"; } | psql -X -v ON_ERROR_STOP=1 --single-transaction \${POSTGRES_URL:+\"\$POSTGRES_URL\"} -f -" ;;
    repair) script="printf '%s\\n' \"\$INCIDENT_SQL\" | psql -X -v ON_ERROR_STOP=1 $([[ ${opt[non-transactional]:-} == true ]] || echo --single-transaction) \${POSTGRES_URL:+\"\$POSTGRES_URL\"} -f -" ;;
    *) die "render-job needs inspect, force, migrate, repair, check or metadata" ;;
  esac
  jq --arg kind "$1" --arg image "$image" --arg psql "$psql_image" --arg script "$script" --arg sql "${incident_sql:-}" \
    --arg expected "${opt[expected-version]:-}" --arg target "${opt[target-version]:-}" --arg confirm "${opt[confirm-target-version]:-}" \
    -f "$root/scripts/ops/migration-incident-job.jq" "$dir/job.json"
}

last_log=''
run_job() {
  local stamp name status=''
  stamp=$dir/$(date -u +%Y%m%dT%H%M%S%N)-$1
  render_job "$1" >"$stamp.job.json" || die "cannot render the $1 Job"
  if ! $execute; then
    echo "dry run, would create the Job in $stamp.job.json" >&2
    return 0
  fi
  name=$(change kubectl -n "$namespace" create -f "$stamp.job.json" -o name) || die "cannot create the $1 Job"
  for i in $(seq 1800); do
    status=$(read_ kubectl -n "$namespace" get "$name" -o json |
      jq -r 'if (.status.succeeded // 0) > 0 then "succeeded" elif (.status.failed // 0) > 0 then "failed" else "" end') || true
    [[ -n $status ]] && break
    if ((i == 150)) && read_ kubectl -n "$namespace" get pods -l "job-name=${name#*/}" -o json |
      jq -e 'any(.items[]; .status.phase == "Pending")' >/dev/null; then
      status='stuck Pending for 5 minutes'
      break
    fi
    sleep 2
  done
  last_log=$stamp.log
  read_ kubectl -n "$namespace" logs "$name" --all-containers | tee "$last_log" || true
  [[ $status == succeeded ]] || die "$name ${status:-did not finish}; see $last_log. A Job still running or Pending blocks later commands until it ends or you delete it"
}
