#!/usr/bin/env bash
# Usage: tools/ci/image_migrations.sh [--sha256] <registry>/<repository>(:<tag>|@sha256:<digest>)
# Prints the migration file names under /migrations in a linux/amd64 image, read anonymously from the registry
# API without pulling the image. --sha256 prints "<sha256>  <name>" lines instead, to compare contents.
set -euo pipefail

hashes=false
[[ $1 != --sha256 ]] || { hashes=true; shift; }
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
# Exactly one layer may touch /migrations: files or whiteouts in another would change the image's real set.
found='' tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
while read -r type digest; do
  [[ $type == *gzip ]] && unzip=(gzip -dc) || unzip=(cat)
  get "https://$registry/v2/$repository/blobs/$digest" | "${unzip[@]}" >"$tmp/layer"
  tar -t -f "$tmp/layer" >"$tmp/list"
  grep -qE '^\.?/?(migrations/.|\.wh\.migrations$)' "$tmp/list" || continue
  [[ -z $found ]] || { echo "image_migrations: /migrations is in more than one layer of $ref" >&2; exit 1; }
  found=$digest
  mv "$tmp/layer" "$tmp/migrations.tar" && mv "$tmp/list" "$tmp/migrations.list"
done < <(jq -r '.layers[] | "\(.mediaType) \(.digest)"' <<<"$body")
names=$([[ -z $found ]] || sed -nE 's#^\.?/?migrations/([^/]+\.sql)$#\1#p' "$tmp/migrations.list" | sort)
[[ -n $names ]] || { echo "image_migrations: no /migrations/*.sql in $ref" >&2; exit 1; }
if ! $hashes; then
  echo "$names"
else
  mkdir "$tmp/x" && tar -x -C "$tmp/x" -f "$tmp/migrations.tar" --wildcards '*migrations/*.sql'
  (cd "$tmp/x/migrations" && xargs sha256sum <<<"$names")
fi
