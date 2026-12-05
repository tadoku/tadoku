#!/usr/bin/env bash
# Usage: tools/ci/check_pr_diff.sh [base]  (default: merge-base with origin/main)
# Rejects added Go lines over 120 columns (tab = 4), added private keys or kubeconfig credentials, added plan,
# notes or media files outside asset directories, and changes to a TLA+ model's sources without a change to the
# model's .tla file; the tla-unaffected label (TLA_UNAFFECTED=true) allows the change. Also rejects changing a
# released job payload golden (domain/jobs/testdata) and adding an omitempty or omitzero field to a released payload
# type.
# Frontend: new files in the legacy ui package, webv2 or styleguide need the legacy-fix label (LEGACY_FIX=true);
# new work goes on paper-ui. An added paper/no-effect exception needs an added or changed e2e spec in the same app,
# or tests/ in the same package. Frontend images declare no build argument but VITE_BUILD_ID, and take no
# private CA or NODE_EXTRA_CA_CERTS: supply those at runtime.
set -euo pipefail
tools_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$(git rev-parse --show-toplevel)"

base=${1:-$(git merge-base origin/main HEAD)}
status=0

# Diff a throwaway index holding the whole working tree, so unstaged and untracked files count as added.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# -p keeps the index mtime, which git compares with file mtimes to catch same-size edits made in the same second.
cp -p "$(git rev-parse --git-path index)" "$tmp/index" 2>/dev/null || true
export GIT_INDEX_FILE=$tmp/index
git add -A
# Fixed output format, whatever the user's git config says.
tree_diff() { git -c core.quotePath=false diff --cached --no-color --no-ext-diff --src-prefix=a/ --dst-prefix=b/ "$@"; }

long_lines=$(
  tree_diff -U0 "$base" -- '*.go' ':!**/generated/**' |
    awk '
      /^\+\+\+ / { file = substr($0, 7); next }
      /^@@/ { split($3, hunk, ","); line = substr(hunk[1], 2); next }
      /^\+/ { text = substr($0, 2); gsub(/\t/, "    ", text)
              if (length(text) > 120) print file ":" line ":" length(text) " columns"; line++ }
    ' | while IFS=: read -r file line rest; do
      head -n 5 "$file" | grep -q '^// Code generated .* DO NOT EDIT\.$' || echo "$file:$line:$rest"
    done
)
while IFS=: read -r file line rest; do
  [[ -n $file ]] || continue
  echo "::error file=$file,line=$line::$file:$line is $rest; wrap Go lines at 120 columns, one parameter, argument or clause per line."
  status=1
done <<<"$long_lines"

while IFS=: read -r path rest; do
  [[ -n $path ]] || continue
  echo "::error file=$path::$path adds a private key or kubeconfig credential; never commit secrets."
  status=1
done < <(tree_diff "$base" | awk '/^\+\+\+ / { file = substr($0, 7) }
  /^\+.*(-----BEGIN ([A-Z]+ )?PRIVATE KEY-----|client-key-data[:])/ { print file ":" }' | sort -u)

while read -r path; do
  [[ -n $path ]] || continue
  name=$(basename "$path")
  if [[ ${name,,} =~ ^(plan|plans|notes|todo|wip|scratch)([-_.].*)?\.md$ ]]; then
    echo "::error file=$path::$path looks like a plan or work-in-progress note; keep it out of the repository."
    status=1
  elif [[ ${name,,} =~ \.(png|jpe?g|gif|webp|webm|mp4|mov)$ && ! $path =~ (^|/)(public|static|assets)/ ]]; then
    echo "::error file=$path::$path is media outside a public, static or assets directory; attach verification evidence to the pull request instead."
    status=1
  fi
done < <(tree_diff --no-renames --name-only --diff-filter=A "$base")
# Stored job rows outlive releases, so a released payload golden is frozen; retirement deletes it.
while read -r path; do
  [[ -n $path ]] || continue
  echo "::error file=$path::$path is the stored payload of a released job version; add a new versioned type with \
its own golden instead of changing it."
  status=1
done < <(tree_diff --no-renames --name-only --diff-filter=MT "$base" -- \
  'services/tadoku-api/domain/jobs/testdata/*.json')
# A field omitted when empty is invisible to the payload golden; a new versioned type may still use one. A field is
# new when its job type (or its struct, without a one-statement Type method) lacks it on the base, and allowed only
# when that job type has no golden on the base. tools/ci/payloadfields attributes fields with go/parser.
jobs=services/tadoku-api/domain/jobs
if ! tree_diff --quiet "$base" -- "$jobs/*.go" ':!*_test.go'; then
  go -C "$tools_root" build -buildvcs=false -o "$tmp/payloadfields" ./tools/ci/payloadfields
  mkdir -p "$tmp/base"
  if git cat-file -e "$base:$jobs" 2>/dev/null; then
    git archive "$base" -- "$jobs" | tar -x -C "$tmp/base"
  fi
  omitted() {
    [[ -d $1 ]] || return 0
    "$tmp/payloadfields" "$1" | awk -F'\t' -v OFS='\t' '{ print ($1 == "-" ? "struct " $2 : $1), $3, $4, $2 }'
  }
  omitted "$tmp/base/$jobs" >"$tmp/base-fields"
  if ! omitted "$jobs" >"$tmp/head-fields"; then
    echo "::error file=$jobs::tools/ci/payloadfields cannot read $jobs; fix the Go syntax error it reports."
    status=1
  fi
  while IFS=$'\t' read -r owner name position struct; do
    if [[ $owner != "struct "* ]]; then
      git cat-file -e "$base:$jobs/testdata/$owner.json" 2>/dev/null || continue
      what="released job type $owner ($struct),"
    else
      what="$struct, whose job type this check cannot resolve from a one-statement Type method,"
    fi
    IFS=: read -r path line _ <<<"$position"
    echo "::error file=$path,line=$line::$path:$line adds omitted-when-empty field $name to $what which strict \
decoding in older workers rejects and the golden cannot see; add a new versioned type instead."
    status=1
  done < <(awk -F'\t' 'FILENAME == ARGV[1] { seen[$1 FS $2]; next } !(($1 FS $2) in seen)' \
    "$tmp/base-fields" "$tmp/head-fields")
fi
changed=$(tree_diff --no-renames --name-only "$base")

if [[ ${LEGACY_FIX:-} != true ]]; then
  while read -r path; do
    [[ -n $path ]] || continue
    echo "::error file=$path::$path is new in a legacy frontend package; build new work on paper-ui, or add the \
legacy-fix label (LEGACY_FIX=true locally) for a fix to webv2 or its ui package."
    status=1
  done < <(tree_diff --no-renames --name-only --diff-filter=A "$base" -- frontend/packages/ui frontend/apps/webv2 \
    frontend/apps/styleguide)
fi

# An added paper/no-effect exception in an app or package needs an added or changed *.spec.* or *.test.* file in that
# app's e2e/ (that package's tests/) in the same pull request; a deletion or a helper edit does not verify a journey.
specs=$(tree_diff --no-renames --name-only --diff-filter=AM "$base" -- frontend)
while IFS=: read -r path line; do
  [[ -n $path ]] || continue
  owner=$(cut -d/ -f1-3 <<<"$path")
  tests=$owner/e2e
  [[ $owner == frontend/packages/* ]] && tests=$owner/tests
  grep -qE "^$tests/(.*/)?[^/]+\.(spec|test)\.[^/]+$" <<<"$specs" && continue
  echo "::error file=$path,line=$line::$path:$line adds a paper/no-effect exception; add or change a *.spec.* or *.test.* file in $tests/ \
for the journey it affects in the same pull request, so the journey is verified."
  status=1
done < <(tree_diff -U0 "$base" -- 'frontend/apps/*' 'frontend/packages/*' | awk '
  /^\+\+\+ / { file = substr($0, 7); next }
  /^@@/ { split($3, hunk, ","); line = substr(hunk[1], 2); next }
  /^\+/ { if ($0 ~ /disable.*paper\/no-effect/) print file ":" line; line++ }')

while IFS=: read -r path reason; do
  [[ -n $path ]] || continue
  echo "::error file=$path::$path $reason"
  status=1
# A build argument reaches an image only through an ARG line, so the frontend Dockerfiles' ARG lines are the check.
done < <(tree_diff -U0 "$base" -- 'frontend/apps/*/Dockerfile' |
  awk '
    /^\+\+\+ / { file = substr($0, 7); next }
    !/^\+/ { held = ""; next }
    # A backslash continues an instruction on the next line, so continued lines are judged as one.
    { raw = held substr($0, 2); held = "" }
    raw ~ /\\[ \t]*$/ { sub(/\\[ \t]*$/, " ", raw); held = raw; next }
    { line = toupper(raw) }
    # Instructions are case-insensitive; argument names are not.
    line ~ /^[ \t]*ARG[ \t]/ && raw !~ /^[ \t]*[Aa][Rr][Gg][ \t]+VITE_BUILD_ID(=[^ \t]*)?[ \t]*$/ {
      print file ":adds a build argument other than VITE_BUILD_ID; never pass credentials at build time." }
    line ~ /\.(CRT|PEM)([^A-Z0-9_]|$)/ && line !~ /^[ \t]*#/ {
      print file ":names a certificate file; never copy one into the image, supply a private CA at runtime." }
    line ~ /^[ \t]*(COPY|ADD)[ \t].*(CA-CERTIFICATES|\/ETC\/SSL)/ || line ~ /UPDATE-CA-CERTIFICATES/ {
      print file ":adds a certificate to the image CA store; supply a private CA at runtime." }
    line ~ /NODE_EXTRA_CA_CERTS/ && line !~ /^[ \t]*#/ {
      print file ":sets NODE_EXTRA_CA_CERTS in the image; set it at runtime." }')
# A model lists its sources in a "\* Sources:" header block; docs pages it cites are background, not sources.
for model in services/tadoku-api/spec/tla/*.tla; do
  [[ -f $model ]] || continue
  model_changed=false
  grep -qxF "$model" <<<"$changed" && model_changed=true
  sources=$(awk '/^\\\* Sources:/ { block = 1; next } block && /^\\\*[[:space:]]+[^[:space:]]/ { print $2; next } block { exit }' \
    "$model" | grep -v '^docs/' || true)
  if [[ -z $sources ]]; then
    echo "::error file=$model::$model has no \"\\* Sources:\" header block naming the code it describes."
    status=1
  fi
  while read -r source; do
    [[ -n $source ]] || continue
    IFS=/ read -ra parts <<<"$source"
    canonical=true
    [[ $source == */ ]] && canonical=false
    for part in "${parts[@]}"; do
      [[ -n $part && $part != . && $part != .. ]] || canonical=false
    done
    if [[ $canonical == false ]]; then
      echo "::error file=$model::$model names $source; write sources as repository-relative paths."
      status=1
    elif [[ ! -f $source ]]; then
      echo "::error file=$model::$model names $source, which is not a file; update the model's header."
      status=1
    elif [[ $model_changed == false && ${TLA_UNAFFECTED:-} != true ]] && grep -qxF "$source" <<<"$changed"; then
      echo "::error file=$source::$source is a source of $model; update the model in the same pull request and run \
its check, or add the tla-unaffected label (TLA_UNAFFECTED=true locally) when the change cannot affect the model."
      status=1
    fi
  done <<<"$sources"
done
exit "$status"
