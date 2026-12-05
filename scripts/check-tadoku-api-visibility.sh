#!/usr/bin/env bash
# Usage: scripts/check-tadoku-api-visibility.sh
# Fails when a Tadoku API Go library is public or visible outside Tadoku API, or when a library under features/,
# domain/, infra/ or internal/ names anything broader than its layer's consumer group (see the package groups in
# services/tadoku-api/BUILD.bazel): a package's :__pkg__ or a subtree inside the layer is allowed.
set -euo pipefail

api=//services/tadoku-api
libs() { echo "kind('go_library', $api/$1...)"; }
# layer <dir> <group>: the layer's libraries whose visibility names anything but the group, a package's :__pkg__,
# a subtree of the layer, or private.
layer() {
  local entry="($api:$2_consumers|$api/[^:,\\]]+:__pkg__|$api/$1/[^:,\\]]*:__subpackages__|//visibility:private)"
  echo "($(libs "$1/") except attr('visibility', '^\\[$entry(, $entry)*\\]\$', $(libs "$1/")))"
}

violations=$(bazel query --lockfile_mode=error \
  "attr('visibility', '//visibility:public', $(libs '')) union ($(libs '') except attr('visibility', '$api:|$api/|//visibility:private', $(libs '')))")
layer_violations=$(bazel query --lockfile_mode=error \
  "$(layer features feature) union $(layer domain domain) union $(layer infra infrastructure) union $(layer internal internal)")

if [[ -n "$violations" ]]; then
  echo "Tadoku API Go libraries must be private or scoped to Tadoku API (Gazelle generates public libraries):" >&2
  echo "$violations" >&2
fi
if [[ -n "$layer_violations" ]]; then
  echo "Use the layer's group: features/ $api:feature_consumers, domain/ $api:domain_consumers," \
    "infra/ $api:infrastructure_consumers, internal/ $api:internal_consumers, or a narrower label:" >&2
  echo "$layer_violations" >&2
fi
[[ -z "$violations$layer_violations" ]]
