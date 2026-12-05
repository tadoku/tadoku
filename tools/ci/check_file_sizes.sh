#!/usr/bin/env bash
# Fails when a handwritten text file is over 20,000 bytes (about 5,000 tokens at 4 bytes per token), or an OpenAPI
# contract fragment under services/tadoku-api/spec/openapi/ is over 16,384 bytes.
# Checks tracked and untracked, unignored files that exist. Skips binary files and files marked
# linguist-generated=true in .gitattributes.
set -euo pipefail

limit=20000
# limit_for <path>: the byte limit for a path.
limit_for() { [[ $1 == services/tadoku-api/spec/openapi/* ]] && echo 16384 || echo "$limit"; }
cd "$(git rev-parse --show-toplevel)"

oversized=$(
  git ls-files -z --cached --others --exclude-standard |
    { xargs -0 stat -c '%s %n' 2>/dev/null || true; } |
    while read -r size path; do
      max=$limit
      [[ $path != services/tadoku-api/spec/openapi/* ]] || max=16384
      ((size > max)) || continue
      grep -Iq . "$path" || continue
      [[ $(git check-attr linguist-generated -- "$path") == *": true" ]] && continue
      echo "$path"
    done |
    sort -u
)
[[ -z $oversized ]] && exit 0

while read -r path; do
  size=$(stat -c %s "$path")
  echo "::error file=$path::$path is $size bytes (about $((size / 4)) tokens); the limit is $(limit_for "$path") bytes."
done <<<"$oversized"
cat <<'EOF'

Split each file along its existing responsibilities so a reader can work on one part without the rest:
- Go: move a cohesive group of declarations, or a group of tests and their fixtures, into another file
  in the same package. Run bazel run //:gazelle afterwards.
- TypeScript and React: move a component, hook or domain group with its types into its own module.
  Keep a package's public exports; inside an app, import from the new module instead of re-exporting.
- Markdown: move a self-contained topic to its own page, link to it and keep the sidebar current.
- OpenAPI fragments: split along the API's areas into paths/<source>-<area>.yaml or schemas/<source>-<area>.yaml
  and list the new fragment in scripts/generate-openapi.sh.
- YAML and scripts: move an independent job, step script or schema into its own file while keeping
  the entry point that tools and workflows already read.
Do not split by line count, add pass-through modules or move one operation across files.
Mark a generated file linguist-generated=true in .gitattributes instead of splitting it.
EOF
exit 1
