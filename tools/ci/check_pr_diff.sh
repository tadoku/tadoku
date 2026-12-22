#!/usr/bin/env bash
# Usage: tools/ci/check_pr_diff.sh [base]  (default: merge-base with origin/main)
# Rejects added Go lines over 120 columns (tab = 4), added private keys or kubeconfig credentials, added plan,
# notes or media files outside asset directories, and changes to a TLA+ model's sources without a change to the
# model's .tla file; the tla-unaffected label (TLA_UNAFFECTED=true) allows the change. Also rejects:
# - changing a released job payload golden (domain/jobs/testdata), or adding an omitempty or omitzero field to a
#   released payload type;
# - a whitespace-only change to a handwritten file other than test data and Python, YAML, Markdown, Starlark, TLA+
#   and Makefiles, where indentation is syntax: reformat only what you change; the reformat label (REFORMAT=true)
#   allows a deliberate reformatting pull request;
# - a change to authentication or shared ban enforcement (internal/permissions) bundled with anything but its tests, test data and docs;
#   the auth-bundled label (AUTH_BUNDLED=true) allows it;
# - removing a key from the fixture JWKS, which signed tokens in the e2e test data still name;
# - a path added to tools/ci/gopolicy/test-layout-allowlist.txt, which only shrinks;
# - new Kratos references in services/ or k8s/: Kratos is offline, and nothing may start it or call its APIs;
# - fixture credentials (TADOKU_DEV_{ADMIN,READER}_{EMAIL,PASSWORD}) set to a literal: override them outside Git;
# - a file under .dev/ that is not a task or workload .dev/config.yaml or .dev/BUILD.bazel names, or a dev-cli file:
#   pass local overrides with dev <command> --config <ignored file>;
# - a literal token, password, secret or key in a bazelrc: Bazel records flags in its logs;
# - a dependency promoted from // indirect in go.mod with a different version: promote it as pinned;
# - newTag or newName edits in k8s/dev/base/kustomization.yaml (adding or removing an image is fine): change tag
#   selections in the homelab repository's tadoku-dev Application, whose Image Updater writes only digests here;
# - deleting or renaming a shared SQL fixture in scripts/dev/seed/;
# - cascade or table discovery (information_schema, pg_tables) in the e2e test cleanup: list each table;
# - a line in services/tadoku-api/MIGRATION_LOG.md that is not a heading or a - [ ] / - [x] checkbox;
# - an ADR (docs/docs/adr/NNN-*.md) that skips or reuses a number or does not follow the template it prints.
# Frontend: an added paper/no-effect exception needs an added or changed e2e spec in the same app,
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
fail() { echo "::error file=$1::$1 $2"; status=1; }

# Line rules over the added (+) and removed (-) lines of each file.
while IFS=$'\t' read -r path message; do
  [[ -n $path ]] && fail "$path" "$message"
done < <(tree_diff -U0 "$base" | awk '
  /^\+\+\+ / { file = substr($0, 7); next }
  /^--- / { next }
  /^[-+]/ { sign = substr($0, 1, 1); text = substr($0, 2) } !/^[-+]/ { next }
  sign == "+" && file ~ /^(services|k8s)\// && file !~ /(_test\.go|\.md)$/ && tolower(text) ~ /kratos/ {
    print file "\tnames Kratos. Production Kratos is offline: never start it or use its APIs." }
  sign == "+" && file !~ /(_test\.[a-z]+|\.test\.[cm]?[jt]s|\.md)$/ &&
    text ~ /TADOKU_DEV_(ADMIN|READER)_(EMAIL|PASSWORD)["'"'"']?[ \t]*[:=][ \t]*["'"'"']?[^$"'"'"' \t-]/ {
    print file "\tsets a fixture credential to a literal; override TADOKU_DEV_* outside Git." }
  sign == "+" && file ~ /(^|\/)\.?bazelrc$|\.bazelrc$/ && text ~ /[A-Z_]*(TOKEN|PASSWORD|SECRET|KEY)[A-Z_]*=[^$ \t]/ {
    print file "\tputs a secret value in a Bazel flag, which Bazel logs; pass the variable by name instead." }
  sign == "+" && file == "services/tadoku-api/internal/testpostgres/cleanup.sql" && tolower(text) ~ /^[^-]*cascade/ {
    print file "\tuses cascade; list each table the reset truncates." }
  sign == "+" && file ~ /^services\/tadoku-api\/internal\/testpostgres\// && file !~ /(_test\.go|\/testdata\/.*)$/ &&
    tolower(text) ~ /information_schema|pg_tables/ { print file "\tdiscovers tables; list each table the reset truncates." }
  sign == "+" && file == "services/tadoku-api/MIGRATION_LOG.md" && text !~ /^(#.*|[ \t]*|- \[[ x]\] .*)$/ {
    print file "\tkeeps notes only as headings and - [ ] checkbox items." }
  file ~ /(^|\/)go\.mod$/ && sign == "-" && text ~ /\/\/ indirect/ { split(text, f, " "); was[file " " f[1]] = f[2] }
  file ~ /(^|\/)go\.mod$/ && sign == "+" && text !~ /\/\/ indirect/ && split(text, f, " ") >= 2 { now[file " " f[1]] = f[2] }
  END { for (m in now) if (m in was && now[m] != was[m]) { split(m, f, " ")
    print f[1] "\tpromotes " f[2] " from indirect and changes its version from " was[m] " to " now[m] \
      "; promote it at its pinned version, then upgrade it separately." } }
' | sort -u)

# Whitespace-only changes to handwritten files.
if [[ ${REFORMAT:-} != true ]]; then
  while read -r path; do
    [[ -n $path && -f $path ]] || continue
    [[ ! $path =~ \.(py|ya?ml|mdx?|bzl|star|tla)$|(^|/)(Makefile|BUILD(\.bazel)?)$|/testdata/ ]] || continue # indentation is syntax there
    head -n 5 "$path" | grep -q 'Code generated .* DO NOT EDIT' && continue
    tree_diff --quiet -w --ignore-blank-lines "$base" -- "$path" &&
      fail "$path" "changes only whitespace; reformat only code you change, or add the reformat label."
  done < <(tree_diff --no-renames --name-only --diff-filter=M "$base")
fi

# Image Updater tag selections: an image in both revisions keeps its newTag and newName.
kust=k8s/dev/base/kustomization.yaml
selections() {
  python3 -c 'import sys, yaml
for image in (yaml.safe_load(sys.stdin) or {}).get("images") or []:
    print(image.get("name"), image.get("newName"), image.get("newTag"))' | sort
}
if [[ -f $kust ]] && git cat-file -e "$base:$kust" 2>/dev/null; then
  before=$(git show "$base:$kust" | selections) after=$(selections <"$kust")
  while read -r image; do
    if [[ -n $image && $(grep "^$image " <<<"$before") != "$(grep "^$image " <<<"$after")" ]]; then
      fail "$kust" "changes the tag selection of $image; change it in the homelab tadoku-dev Application instead."
    fi
  done < <(comm -12 <(cut -d' ' -f1 <<<"$before" | sort -u) <(cut -d' ' -f1 <<<"$after" | sort -u))
fi

auth='^services/tadoku-api/(transport/http/(authentication|banned_users|callback_authentication|token_authentication)[^/]*\.go|internal/(callbackauth|permissions)/)'
if [[ ${AUTH_BUNDLED:-} != true ]] && grep -qE "$auth" <<<"$changed"; then
  while read -r path; do
    [[ -n $path ]] && fail "$path" "changes alongside authentication or ban enforcement; ship that change in its own pull \
request with only its tests, test data and docs, or add the auth-bundled label."
  done < <(grep -vE "$auth"'|_test\.go$|\.md$|^docs/|/testdata/|(^|/)BUILD\.bazel$|^tools/ci/gopolicy/test-layout-allowlist\.txt$' <<<"$changed" || true)
fi

# gopolicy's test-layout allowlist only shrinks: an entry the base lacks is a new white-box test.
layout=tools/ci/gopolicy/test-layout-allowlist.txt
entries() { grep -vE '^[[:space:]]*(#|$)' | sed -E 's/^[[:space:]]+|[[:space:]]+$//g' | sort -u; }
if [[ -f $layout ]] && git cat-file -e "$base:$layout" 2>/dev/null; then
  while read -r entry; do
    [[ -n $entry ]] && fail "$layout" "adds $entry; the allowlist only shrinks. Write the test as package <name>_test \
through the exported API, or in the service's e2e/."
  done < <(comm -13 <(git show "$base:$layout" | entries) <(entries <"$layout"))
fi

jwks=services/tadoku-api/e2e/testdata/authentication.jwks.json
kids() { grep -oE '"kid"[[:space:]]*:[[:space:]]*"[^"]*"' | sed -E 's/.*"([^"]*)"$/\1/' | sort -u; }
for kid in $(comm -23 <(git show "$base:$jwks" 2>/dev/null | kids) <(cat "$jwks" 2>/dev/null | kids || true)); do
  fail "$jwks" "removes key $kid; checked-in tokens name it. Only add keys."
done

while read -r path; do
  [[ -n $path ]] && fail "$path" "deletes or renames a shared SQL fixture; keep it and edit it in place."
done < <(tree_diff --no-renames --name-only --diff-filter=D "$base" -- 'scripts/dev/seed/*.sql')

while read -r path; do
  [[ $path =~ ^\.dev/[^/]+$ ]] || { [[ $path == .dev/* ]] && fail "$path" "is under .dev/ but not a task, workload or \
dev-cli file; keep local overrides in an ignored file and pass it with dev <command> --config <path>."; continue; }
  name=${path#.dev/}
  # A task or workload YAML is one that .dev/config.yaml or .dev/BUILD.bazel names.
  [[ $name != *.yaml || $name == config.yaml ]] ||
    grep -qE "(\.dev/|\")${name//./\\.}(\"|[[:space:]]|$)" .dev/config.yaml .dev/BUILD.bazel 2>/dev/null || name=override
  [[ $name =~ ^([a-z0-9-]+\.(yaml|bzl)|BUILD\.bazel|seed\.sql|tenant\.sh|README\.md|acceptance\.md|dev-cli-version)$ ]] ||
    fail "$path" "is under .dev/ but not a task, workload or dev-cli file; keep local overrides in an ignored file and \
pass it with dev <command> --config <path>."
done < <(tree_diff --no-renames --name-only --diff-filter=A "$base" -- .dev)

last=$(git ls-tree --name-only "$base" docs/docs/adr/ | sed -nE 's|.*/([0-9]{3})-[^/]*\.md$|\1|p' | sort | tail -n 1)
while read -r path; do
  [[ -n $path ]] || continue
  [[ $path =~ ^docs/docs/adr/[0-9]{3}-[a-z0-9-]+\.md$ ]] || { fail "$path" "name ADRs docs/docs/adr/NNN-title.md."; continue; }
  number=${path#docs/docs/adr/}
  number=${number%%-*}
  last=$(printf '%03d' $((10#${last:-0} + 1)))
  [[ $number == "$last" ]] || fail "$path" "has number $number; the next free ADR number is $last."
  for line in "^# \[$number\] " '^[-*] Status: ' '^[-*] Author: @' '^[-*] Date: [0-9]{4}-[0-9]{2}-[0-9]{2}$' '^## Context$' \
    '^## Considered options$' '^## Decision$' '^## Outcome$'; do
    grep -qE "$line" "$path" && continue
    fail "$path" "lacks a line matching $line. Write ADRs from this template:
# [NNN] Title
- Status: [proposed | rejected | accepted | deprecated | ... | superseded by ADR-NNN]
- Author: @githubhandle
- Date: YYYY-MM-DD
## Context
## Considered options
## Decision
## Outcome"
    break
  done
done < <(tree_diff --no-renames --name-only --diff-filter=A "$base" -- 'docs/docs/adr/*.md' | sort)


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
    !/^\+/ { next }
    { line = toupper(substr($0, 2)) }
    # Instructions are case-insensitive; argument names are not.
    line ~ /^[ \t]*ARG[ \t]/ && substr($0, 2) !~ /^[ \t]*[Aa][Rr][Gg][ \t]+VITE_BUILD_ID(=[^ \t]*)?[ \t]*$/ {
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
