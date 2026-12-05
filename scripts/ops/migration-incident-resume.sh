# resume for scripts/ops/migration-incident, which sources this file.

# synced_image: --image must be the image, by digest, of the migrate container of the migration Job ($job) in
# Argo CD's target manifests, so the no-change rerun checks the release that synced.
synced_image() {
  local manifests images
  manifests=$(read_ argocd app manifests "$app") || die "cannot read the manifests Argo CD syncs for $app"
  images=$(python3 -c '
import sys, yaml
for doc in yaml.safe_load_all(sys.stdin):
    if doc and doc.get("kind") == "Job" and doc.get("metadata", {}).get("name") == sys.argv[1]:
        for c in doc["spec"]["template"]["spec"].get("containers", []):
            if c.get("name") == "migrate":
                print(c.get("image", ""))' "$job" <<<"$manifests") || die "cannot parse the manifests Argo CD syncs for $app"
  [[ -n $images ]] || die "Argo CD's manifests for $app have no migration Job $job with a migrate container"
  # Same repository (a tag next to the digest is ignored) and same digest.
  repository() { local r=${1%@*}; [[ ${r##*/} != *:* ]] || r=${r%:*}; echo "$r"; }
  [[ $images != *$'\n'* && $images == *@sha256:* && ${images#*@} == "${opt[image]#*@}" &&
    $(repository "$images") == "$(repository "${opt[image]}")" ]] ||
    die "Argo CD syncs the migration Job $job with $images, not ${opt[image]}; pass the image it syncs"
}

# manual_sync runs in a subshell on the left of ||, where errexit is off, so every step fails explicitly.
manual_sync() {
  change argocd app sync "$app" || die "argocd app sync failed"
  change argocd app wait "$app" --operation --health --timeout 1800 || die "argocd app wait failed"
  $execute || return 0
  read_ argocd app get "$app" -o json >"$dir/application-after.json" || die "cannot read $app"
  jq -e --arg job "$job" '.status.operationState.phase == "Succeeded" and (.status.operationState.syncResult.resources // [] | any(
      .kind == "Job" and .name == $job and .hookPhase == "Succeeded") and any(.kind == "Deployment" and .status == "Synced"))' \
    "$dir/application-after.json" >/dev/null || die "the sync, its migration hook or its Deployment rollout did not succeed; see $dir/application-after.json"
  run_job inspect
  grep -q ' dirty=false$' "$last_log" || die "the database is still dirty; see $last_log"
  check_available
  read_ curl -fsS -o /dev/null "${opt[smoke-url]}" || die "smoke check ${opt[smoke-url]} failed"
  run_job check
  run_job migrate
  grep -qx 'no change' "$last_log" || die "rerunning the migration did not print no change; see $last_log"
}

resume() {
  [[ -z $branch ]] || die "resume is for production; for a branch, rerun dev up"
  local project status=0 id
  require_collected
  if [[ ${opt[automated]:-} == true ]]; then
    [[ -f $dir/manual-sync-finished ]] || die "run resume --manual-sync first"
    local soak=$(($(cat "$dir/manual-sync-finished") + 86400))
    (($(date +%s) >= soak)) || die "the soak runs until $(date -u -d "@$soak" +%FT%TZ); resume automated sync after it"
    jq -e '.spec.syncPolicy.automated | . != null and .enabled != false' "$dir/application-before.json" >/dev/null ||
      echo "warning: $app did not sync automatically before contain either; restoring that policy" >&2
    project=$(read_ argocd app get "$app" -o json | jq -r .spec.project)
    manual_sync_off "$project"
    id=$own_any
    change argocd app patch "$app" --type json --patch "$(jq -c '[{op: "add", path: "/spec/syncPolicy", value: .spec.syncPolicy}]' "$dir/application-before.json")"
    if [[ -n $id ]]; then change argocd proj windows delete "$project" "$id"; fi
    return 0
  fi
  [[ ${opt[manual-sync]:-} == true ]] || die "resume needs --manual-sync or --automated"
  need image smoke-url check-sql
  require_contained
  synced_image
  keep_sql check "${opt[check-sql]}"
  if $execute; then rm -f "$dir/manual-sync-finished"; fi
  project=$(read_ argocd app get "$app" -o json | jq -r .spec.project)
  windows "$project"
  change argocd proj windows enable-manual-sync "$project" "$own_off"
  trap 'windows "$project"; change argocd proj windows disable-manual-sync "$project" "$own_any"' EXIT
  (manual_sync) || status=$?
  trap - EXIT
  windows "$project"
  change argocd proj windows disable-manual-sync "$project" "$own_any" ||
    die "could not turn manual sync off for this incident's deny window; turn it off, then rerun resume --manual-sync"
  ((status == 0)) || die "resume failed; the deny window stays with manual sync off. Fix the cause, then rerun resume --manual-sync"
  if $execute; then date +%s >"$dir/manual-sync-finished"; fi
}
