#!/usr/bin/env bash
# Usage: tools/ci/image_migrations.sh <registry>/<repository>(:<tag>|@sha256:<digest>)
# Prints the migration file names under /migrations in a linux/amd64 image, read anonymously from the registry
# API without pulling the image.
set -euo pipefail

ref=$1
registry=${ref%%/*}
rest=${ref#*/}
if [[ $rest == *@* ]]; then
  repository=${rest%@*} reference=${rest#*@}
  repository=${repository%:*}
elif [[ ${rest##*/} == *:* ]]; then
  repository=${rest%:*} reference=${rest##*:}
else
  repository=$rest reference=latest
fi
token=$(curl -fsS "https://$registry/token?scope=repository:$repository:pull" | jq -r .token)
get() { curl -fsSL -H "Authorization: Bearer $token" "$@"; }
manifest() {
  get -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json' \
    "https://$registry/v2/$repository/manifests/$1"
}

body=$(manifest "$reference")
platform=$(jq -r '.manifests[]? | select(.platform.os == "linux" and .platform.architecture == "amd64") | .digest' <<<"$body" | head -n1)
[[ -z $platform ]] || body=$(manifest "$platform")
# The migrations are in a late layer, so read layers from the top and stop at the first that has them.
while read -r type digest; do
  [[ $type == *gzip ]] && unzip=(gzip -dc) || unzip=(cat)
  names=$(get "https://$registry/v2/$repository/blobs/$digest" | "${unzip[@]}" | tar -t | sed -nE 's#^\.?/?migrations/([^/]+\.sql)$#\1#p')
  if [[ -n $names ]]; then
    sort <<<"$names"
    exit 0
  fi
done < <(jq -r '.layers | reverse[] | "\(.mediaType) \(.digest)"' <<<"$body")
echo "image_migrations: no /migrations/*.sql in $ref" >&2
exit 1
