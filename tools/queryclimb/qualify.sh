#!/usr/bin/env bash
# Usage: tools/queryclimb/qualify.sh --binary <queryclimb> --root <repo-root> --evidence <new-dir>
#          --template <db> --cases <file> --source-db <db> --candidate-db <db>
#          --single-case <file> --source-oracle <file>
#
# Runs the queryclimb qualification journeys, in order, against the local query-climb PostgreSQL:
#   qualification, baseline_buffer, aa_calibration, aa_page (source and candidate databases, a single-case
#   file with include_rows and its source page oracle), isolation (template), page (template, cases), aa_live
#   (template, cases: two real A/A collector runs) and migration (template). Each journey writes to
#   <new-dir>/<journey> and the run stops at the first failure.
#
# --binary is the frozen queryclimb binary: it must live outside this checkout and outside --root, including
# the Bazel output either one built. --root is the checkout whose SQL the journeys measure. --evidence must be
# a new directory outside every Git checkout.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
self=$(cd "$here/../.." && pwd)
die() {
  echo "qualify: $*" >&2
  exit 1
}

declare -A arg=()
names=(binary root evidence template cases source-db candidate-db single-case source-oracle)
while (($#)); do
  case $1 in
    -h | --help) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' "$0"; exit 0 ;;
    --*) (($# > 1)) || die "$1 needs a value; see --help"; arg[${1#--}]=$2; shift 2 ;;
    *) die "unexpected argument $1; see --help" ;;
  esac
done
for name in "${names[@]}"; do
  [[ -n ${arg[$name]:-} ]] || die "missing --$name; see --help"
done
binary=${arg[binary]} root=${arg[root]} evidence=${arg[evidence]}
template=${arg[template]}

[[ ! -e $evidence ]] || die "$evidence exists; use a new evidence directory"
dir=$(realpath -m "$evidence")
while [[ $dir != / ]]; do
  [[ ! -e $dir/.git ]] || die "$evidence is inside the Git checkout $dir; keep evidence outside Git"
  dir=$(dirname "$dir")
done
real=$(realpath -e "$binary") || die "no binary at $binary"
for checkout in "$self" "$root"; do
  for dir in "$checkout" "$checkout/bazel-out"; do
    dir=$(realpath -e "$dir" 2>/dev/null) || continue
    [[ $real != "$dir"/* ]] || die "$binary was built from $checkout; use a binary frozen outside it"
  done
done

journey() {
  local name=$1
  shift
  echo "qualify: $name" >&2
  python3 "$here/${name}_journey.py" "$@" || die "$name journey failed; evidence in $evidence/$name"
}

mkdir "$evidence"
journey qualification "$binary" "$evidence/qualification"
journey baseline_buffer "$binary" "$evidence/baseline_buffer"
journey aa_calibration "$binary" "$evidence/aa_calibration"
journey aa_page "$binary" "$root" "$evidence/aa_page" "${arg[source-db]}" "${arg[candidate-db]}" \
  "${arg[single-case]}" "${arg[source-oracle]}"
journey isolation "$binary" "$root" "$evidence/isolation" "$template"
journey page "$binary" "$root" "$evidence/page" "$template" "${arg[cases]}"
journey aa_live "$binary" "$root" "$evidence/aa_live" "$template" "${arg[cases]}"
journey migration "$binary" "$root" "$evidence/migration" "$template"
echo "qualify: all journeys passed; evidence in $evidence"
