#!/usr/bin/env bash
# Usage: scripts/dev/activate-base.sh --approved-by <name> [--execute]
#
# DEVELOPMENT ONLY (context homelab-talos-dev). Activates, or rebuilds, the Argo CD development base in
# k8s/dev/base. Provisioning creates fresh development credentials and auth identities; it imports no production
# data or credentials, and this command deletes nothing. Without --execute it only reads, and prints each change
# as "dry run, would run: ...". Rerun it after a failure: a sync already running is waited for, the bootstrap
# keeps existing keys and the seed keeps existing rows.
#
#   --approved-by <name>  Who approved this provisioning. A rebuild after a deletion needs its own approval and
#                         data-disposition decision: an earlier approval, including one for the deletion, does not
#                         cover it. The name is recorded in the Argo CD sync (--info approved-by=<name>) and in the
#                         annotation tadoku.app/bootstrap-approved-by of every Secret the bootstrap writes.
#
# Steps, in order:
#   1. Checks the tadoku-dev Argo CD Application (configured, with development repository access, in the homelab
#      repository) syncs k8s/dev/base from main, merging base changes to main first, and deploys to the development
#      cluster.
#   2. Inventories the canonical hosts with scripts/dev/base-doctor.sh routes and stops on a competing Ingress or
#      HTTPRoute: one can keep serving another workload even when these resources are healthy.
#   3. Starts a full sync (never selective: it skips the migration hooks). The initial sync can wait at the
#      Oathkeeper wave until step 5 supplies the runtime Secrets.
#   4. Waits for the namespaces and the operator-generated database Secrets.
#   5. Runs bash scripts/dev/bootstrap-gitops-secrets.sh --approved-by <name> --execute.
#   6. Waits until the migration Jobs and base workloads are Healthy and the sync succeeded.
#   7. Seeds with make dev-seed EXECUTE=1.
#   8. Prints the live acceptance gates of .dev/acceptance.md, which it does not run: run them yourself.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
die() { echo "$*" >&2; exit 1; }
db=tadoku-dev-db.credentials.postgresql.acid.zalan.do

approved_by='' execute=''
while (($#)); do
  case $1 in
    -h | --help) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' "$0"; exit 0 ;;
    --approved-by) approved_by=${2:-}; shift $(($# > 1 ? 1 : 0)) ;;
    --execute) execute=1 ;;
    *) die "unknown argument $1; see --help" ;;
  esac
  shift
done
[[ -n $approved_by ]] || die "Refusing activation: it needs --approved-by <name> of whoever approved it; see --help"
change() {
  if [[ -n $execute ]]; then "$@"; else echo "dry run, would run: $*"; fi
}

application=$(argocd app get tadoku-dev -o json) || die "cannot read the Argo CD Application tadoku-dev"
jq -e '[.spec.source // empty, .spec.sources[]?] | any((.repoURL // "" | test("^(https://|git@|ssh://git@)github\\.com[:/]tadoku/tadoku(\\.git)?/?$")) and .path == "k8s/dev/base" and (.targetRevision == "main" or .targetRevision == "HEAD"))' \
  <<<"$application" >/dev/null || die "Refusing activation: tadoku-dev does not sync k8s/dev/base from main of github.com/tadoku/tadoku"
# The Application must deploy to the development cluster: its destination is that cluster's API server, or the
# in-cluster one of an Argo CD whose Application object lives in the development cluster.
kube() { kubectl --context homelab-talos-dev "$@"; }
dev_server=https://omni.lab:8100
[[ $(kube config view --minify -o jsonpath='{.clusters[0].cluster.server}') == "$dev_server" ]] ||
  die "Refusing activation: the homelab-talos-dev context must point to $dev_server"
destination=$(jq -r '.spec.destination.server // .spec.destination.name // ""' <<<"$application")
if [[ $destination != "$dev_server" ]]; then
  [[ $destination == https://kubernetes.default.svc || $destination == in-cluster ]] &&
    kube get applications.argoproj.io -A -o json | jq -e --arg uid "$(jq -r .metadata.uid <<<"$application")" \
      'any(.items[]; .metadata.uid == $uid)' >/dev/null ||
    die "Refusing activation: tadoku-dev's destination $destination is not the homelab-talos-dev cluster"
fi
"$root/scripts/dev/base-doctor.sh" routes || die "Refusing activation: a competing route serves a canonical host"

if [[ $(jq -r '.status.operationState.phase // ""' <<<"$application") == Running ]]; then
  echo "A sync is already running; waiting for it."
else
  change argocd app sync tadoku-dev --async --info "approved-by=$approved_by"
fi
change kubectl --context homelab-talos-dev wait --for=create --timeout=30m namespace/tdk-dev-data namespace/tdk-dev-oathkeeper namespace/tdk-dev-tadoku-api
change kubectl --context homelab-talos-dev -n tdk-dev-data wait --for=create --timeout=30m "secret/tadoku.$db" "secret/tadoku-owner.$db"
change bash "$root/scripts/dev/bootstrap-gitops-secrets.sh" --approved-by "$approved_by" --execute
change argocd app wait tadoku-dev --operation --sync --health --timeout 3600
change make dev-seed EXECUTE=1

echo "Now run the live acceptance gates in .dev/acceptance.md:"
grep '^## ' .dev/acceptance.md
