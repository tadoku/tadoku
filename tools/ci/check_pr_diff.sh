#!/usr/bin/env bash
# Usage: tools/ci/check_pr_diff.sh [base]  (default: merge-base with origin/main)
# Rejects added Go lines over 120 columns (tab = 4), added private keys or kubeconfig credentials, added plan,
# notes or media files outside asset directories, and changes to a TLA+ model's sources without a change to the
# model's .tla file; the tla-unaffected label (TLA_UNAFFECTED=true) allows the change. Also rejects changing a
# released job payload golden (domain/jobs/testdata) and adding an omitempty or omitzero field to a released payload
# type.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

base=${1:-$(git merge-base origin/main HEAD)}
status=0

# Diff a throwaway index holding the whole working tree, so unstaged and untracked files count as added.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp "$(git rev-parse --git-path index)" "$tmp/index" 2>/dev/null || true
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
# A field omitted when empty is invisible to the payload golden; a new versioned type may still use one. Only a
# struct whose one-line Type method names a type with no golden on the base counts as new, whatever it is called.
jobs_go=(services/tadoku-api/domain/jobs/*.go)
# Prints the named struct enclosing line $2 of Go file $1, standalone or in a type ( ... ) group, by brace depth
# over gofmt'd code with strings and line comments removed; a nested anonymous struct counts as its parent's.
enclosing_struct() {
  awk -v target="$2" '
    { code = $0; gsub(/`[^`]*`|"([^"\\]|\\.)*"|\/\/.*$/, "", code) }
    depth == 0 && code ~ /^type[[:space:]]*\(/ { group = 1 }
    depth == 0 && group && code ~ /^\)/ { group = 0 }
    depth == 0 && (code ~ /^type[[:space:]]+[A-Za-z0-9_]+[[:space:]]+struct[[:space:]]*\{/ ||
      group && code ~ /^[[:space:]]+[A-Za-z0-9_]+[[:space:]]+struct[[:space:]]*\{/) {
      sub(/^(type)?[[:space:]]+/, "", code); name = code; sub(/[[:space:]].*/, "", name)
    }
    NR == target { if (depth > 0 || code ~ /struct[[:space:]]*\{/) print name; exit }
    { depth += gsub(/\{/, "", code) - gsub(/\}/, "", code); if (depth == 0) name = "" }
  ' "$1"
}
while IFS=: read -r path line; do
  [[ -n $path ]] || continue
  type=$(enclosing_struct "$path" "$line")
  persisted=
  if [[ -n $type ]]; then
    const=$(sed -nE "s/^func \(([A-Za-z_][A-Za-z0-9_]* )?$type\) Type\(\) Type \{ return ([A-Za-z0-9_]+) \}.*/\2/p" \
      "${jobs_go[@]}" | head -n1)
    [[ -n $const ]] && persisted=$(sed -nE \
      "s/^(const)?[[:space:]]*$const[[:space:]]+Type[[:space:]]*=[[:space:]]*\"([^\"]+)\".*/\2/p" \
      "${jobs_go[@]}" | head -n1)
  fi
  if [[ -n $persisted ]]; then
    git cat-file -e "$base:services/tadoku-api/domain/jobs/testdata/$persisted.json" 2>/dev/null || continue
  fi
  echo "::error file=$path,line=$line::$path:$line adds an omitted-when-empty field to \
${type:-a value outside any named struct}, which is released or whose job type this check cannot resolve from a \
one-line Type method; strict decoding in older workers rejects such a field and the golden cannot see it, so add \
a new versioned type instead."
  status=1
done < <(tree_diff -U0 "$base" -- 'services/tadoku-api/domain/jobs/*.go' ':!*_test.go' |
  awk '/^\+\+\+ / { file = substr($0, 7); next }
       /^@@/ { split($3, hunk, ","); line = substr(hunk[1], 2); next }
       /^\+/ { if ($0 ~ /json:"[^"]*,(omitempty|omitzero)/) print file ":" line; line++ }')
changed=$(tree_diff --no-renames --name-only "$base")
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
