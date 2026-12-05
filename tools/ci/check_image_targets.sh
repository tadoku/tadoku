#!/usr/bin/env bash
# Fails when //:load_images or //:push_images misses or adds a production image target under //services/...
set -euo pipefail

status=0
for kind in load push; do
  diff \
    <(bazel query --lockfile_mode=error "attr(name, \"^$kind\$\", kind(\"oci_$kind\", //services/...))" | sort) \
    <(bazel query --lockfile_mode=error "kind(\"oci_$kind\", labels(data, //:${kind}_images))" | sort) ||
    { echo "//:${kind}_images is out of sync with production oci_$kind targets named :$kind under //services/..." >&2; status=1; }
done
exit "$status"
