# PlanetScale incident backup for scripts/ops/migration-incident, which sources this file.

production_branch() {
  read_ pscale branch show "$1" "$2" --org "$3" --format json | jq -e '.production == true' >/dev/null ||
    die "$1/$2 is not the production branch of the database"
}

require_backup() {
  [[ -z $branch ]] || return 0
  need backup-id
  [[ -f $dir/backup ]] || die "no incident backup; run backup first"
  local database pscale_branch org id
  read -r database pscale_branch org id <"$dir/backup"
  [[ ${opt[backup-id]} == "$id" ]] || die "--backup-id ${opt[backup-id]} is not this incident's backup $id"
  production_branch "$database" "$pscale_branch" "$org"
  read_ pscale backup show "$database" "$pscale_branch" "${opt[backup-id]}" --org "$org" --format json |
    jq -e '.state == "success"' >/dev/null || die "${opt[backup-id]} is not a successful backup of $database/$pscale_branch"
}

backup() {
  [[ -z $branch ]] || die "branch databases have no provider backup"
  need database pscale-branch org
  require_collected
  require_contained
  local want="${opt[database]} ${opt[pscale-branch]} ${opt[org]}" file database pscale_branch org id state
  for file in backup backup.pending; do
    [[ -f $dir/$file ]] || continue
    read -r database pscale_branch org id <"$dir/$file"
    [[ "$database $pscale_branch $org" == "$want" ]] || die "this incident's $file $id is of $database/$pscale_branch in org $org," \
      "not ${opt[database]}/${opt[pscale-branch]} in org ${opt[org]}; use a new incident directory for another database"
  done
  production_branch "${opt[database]}" "${opt[pscale-branch]}" "${opt[org]}"
  if [[ -f $dir/backup ]]; then
    echo "this incident already has backup $id; repair and force verify it" >&2
    return 0
  fi
  if [[ -f $dir/backup.pending ]]; then
    echo "waiting for this incident's pending backup $id" >&2
  else
    id=$(change pscale backup create "${opt[database]}" "${opt[pscale-branch]}" --org "${opt[org]}" --format json | jq -r '.id // empty')
    $execute || return 0
    [[ -n $id ]] || die "pscale backup create returned no id"
    echo "$want $id" >"$dir/backup.pending"
  fi
  $execute || return 0
  for _ in $(seq 360); do
    state=$(read_ pscale backup show "${opt[database]}" "${opt[pscale-branch]}" "$id" --org "${opt[org]}" --format json | jq -r .state)
    case $state in
      success)
        echo "${opt[database]} ${opt[pscale-branch]} ${opt[org]} $id" >"$dir/backup"
        rm -f "$dir/backup.pending"
        echo "backup $id verified"
        return 0
        ;;
      failed | canceled) rm -f "$dir/backup.pending"; die "backup $id $state" ;;
    esac
    sleep 10
  done
  die "backup $id is not done yet; rerun backup to keep waiting for it"
}
