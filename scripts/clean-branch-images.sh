#!/usr/bin/env bash
# Usage: scripts/clean-branch-images.sh [--execute]   (run daily by .github/workflows/clean-branch-images.yaml)
#
# Deletes old versions of the production-branch images under ghcr.io/tadoku/tadoku/branches/. Lists what it would
# delete unless given --execute. It keeps each package's newest tagged version, every version updated in the last
# RETENTION_DAYS (14), and the manifests those reference, and skips a package pushed in the last QUIET_HOURS (24).
# A dev up that reuses a version close to 14 days old can see it deleted while the branch is live; rerun dev up.
#
# Needs GH_TOKEN with read:packages, and delete:packages to delete; the workflow's token deletes only if the
# tadoku/tadoku repository holds the Admin role in each package's Manage Actions access settings. It fails, naming
# the package, if a branch package is private: dev-cli resolves branch digests anonymously, so a maintainer makes
# each new package public once in its settings.
set -euo pipefail

DRY_RUN=true
case ${1:-} in
  -h | --help) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' "$0"; exit 0 ;;
  --execute) DRY_RUN=false ;;
  '') ;;
  *) echo "unknown argument $1; see --help" >&2; exit 1 ;;
esac

RETENTION_DAYS="${RETENTION_DAYS:-14}"
QUIET_HOURS="${QUIET_HOURS:-24}"
IMAGES=(tadoku-api tadoku-worker frontend-webv3 frontend-authv2 tenant)
MANIFEST_TYPES="application/vnd.oci.image.index.v1+json,application/vnd.docker.distribution.manifest.list.v2+json,\
application/vnd.oci.image.manifest.v1+json,application/vnd.docker.distribution.manifest.v2+json"

cutoff="$(date -u -d "-${RETENTION_DAYS} days" +%Y-%m-%dT%H:%M:%SZ)"
quiet_since="$(date -u -d "-${QUIET_HOURS} hours" +%Y-%m-%dT%H:%M:%SZ)"
action="would delete"
if [[ "$DRY_RUN" == false ]]; then
  action="deleting"
fi
errors=()
echo "retention cutoff $cutoff, skipping packages pushed since $quiet_since, dry run: $DRY_RUN"

for image in "${IMAGES[@]}"; do
  package="/orgs/tadoku/packages/container/tadoku%2Fbranches%2F${image}"
  repository="tadoku/tadoku/branches/${image}"

  # Pushing a new tag onto an existing digest bumps only the package's updated_at, not the
  # version's, so an old version may back a live branch until the package has been quiet.
  settings="https://github.com/orgs/tadoku/packages/container/tadoku%2Fbranches%2F${image}/settings"
  if ! info="$(gh api "$package" --jq '.visibility + " " + .updated_at')"; then
    errors+=("$image: cannot read package metadata, skipping it. Check that the package exists and GH_TOKEN can read it.")
    continue
  fi
  read -r visibility updated <<<"$info"
  if [[ "$visibility" != public ]]; then
    errors+=("tadoku/branches/${image} is ${visibility}: make it public under Danger Zone in ${settings}")
  fi
  if [[ ! "$updated" < "$quiet_since" ]]; then
    echo "$image: skipped, last push $updated"
    continue
  fi

  if ! versions="$(gh api --paginate --slurp "$package/versions?per_page=100" | jq 'add | sort_by(.updated_at) | reverse')"; then
    errors+=("$image: cannot list versions, skipping this package. Check the API error above and retry.")
    continue
  fi
  keep="$(jq -r --arg cutoff "$cutoff" \
    '(map(select(.metadata.container.tags != [])) | .[0].name // empty), (.[] | select(.updated_at >= $cutoff) | .name)' \
    <<<"$versions" | sort -u)"

  # Kept image indexes still need their platform and attestation manifests; one unread manifest could hide a
  # referenced child, so it skips the package.
  unread='' children=''
  token="$(curl -fsS -u "token:${GH_TOKEN}" "https://ghcr.io/token?scope=repository:${repository}:pull" | jq -er .token)" ||
    unread='a registry token'
  for digest in $keep; do
    [[ -z "$unread" ]] || break
    if manifest="$(curl -fsS -H "Authorization: Bearer $token" -H "Accept: $MANIFEST_TYPES" \
      "https://ghcr.io/v2/${repository}/manifests/${digest}")" &&
      digests="$(jq -er '[.manifests[]?.digest] | join("\n")' <<<"$manifest")"; then
      children+="$digests"$'\n'
    else
      unread="the manifest of $digest"
    fi
  done
  if [[ -n "$unread" ]]; then
    errors+=("$image: cannot read ${unread}, so it deleted nothing in this package")
    continue
  fi
  keep_json="$(printf '%s\n' "$keep" "$children" | jq -R . | jq -sc .)"

  # Tagged versions go first so no index outlives the manifests it references.
  deletions="$(jq -r --argjson keep "$keep_json" '
    map(select(.name | IN($keep[]) | not))
    | sort_by(.metadata.container.tags == [])
    | .[]
    | [.id, .name, .updated_at, (.metadata.container.tags | join(",") | if . == "" then "untagged" else . end)]
    | @tsv' <<<"$versions")"

  echo "$image: $(jq length <<<"$versions") versions, $(grep -c . <<<"$deletions" || true) to delete"
  while IFS=$'\t' read -r id digest version_updated tags; do
    [[ -n "$id" ]] || continue
    echo "$image: $action $digest updated $version_updated tags $tags"
    if [[ "$DRY_RUN" == false ]]; then
      if ! out="$(gh api --method DELETE "$package/versions/$id" --silent 2>&1)"; then
        echo "$out" >&2
        if [[ "$out" == *"HTTP 403"* ]]; then
          echo "$image: deleting needs the tadoku/tadoku repository to hold the Admin role in the package's" \
            "Manage Actions access settings: ${settings}" >&2
        fi
        exit 1
      fi
    fi
  done <<<"$deletions"
done
if ((${#errors[@]})); then
  printf '%s\n' "${errors[@]}" >&2
  exit 1
fi
