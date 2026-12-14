#!/usr/bin/env bash
# Usage: bash scripts/dev/bootstrap-gitops-secrets.sh --approved-by <name> [--execute]
#
# DEVELOPMENT ONLY (context homelab-talos-prod, Tadoku's tdk-dev-* namespaces of the shared homelab cluster). Copies the database credentials into consumer namespaces and
# generates the development-only Oathkeeper keys, keeping existing keys. Run it only with explicit credential or
# bootstrap approval: --approved-by names who approved, and every Secret it writes records it in the annotation
# tadoku.app/bootstrap-approved-by. Never copy credentials from outside the development GitOps namespaces.
# Without --execute it runs every check and lists the Secrets it would write, writing none.
set -euo pipefail
set +x

approved_by='' execute=''
while (($#)); do
  case $1 in
    --execute) execute=1 ;;
    -h | --help) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' "$0"; exit 0 ;;
    --approved-by) approved_by=${2:-}; shift $(($# > 1 ? 1 : 0)) ;;
    *) echo "unknown argument $1; see --help" >&2; exit 1 ;;
  esac
  shift
done
if [ -z "$approved_by" ]; then
  echo "Refusing bootstrap: it needs --approved-by <name> of whoever approved it; see --help" >&2
  exit 1
fi

kube() { kubectl --context homelab-talos-prod "$@"; }
test "$(kube config view --minify -o jsonpath='{.clusters[0].cluster.server}')" = https://omni.lab:8100

for namespace in tdk-dev-data tdk-dev-oathkeeper tdk-dev-tadoku-api; do
  test "$(kube get namespace "$namespace" -o jsonpath='{.metadata.labels.app\.kubernetes\.io/part-of}')" = tadoku-dev
done

check_secret() {
  local namespace="$1" name="$2" ownership="$3"
  shift 3
  local existing
  existing=$(kube -n "$namespace" get secret "$name" --ignore-not-found -o json)
  if [ -z "$existing" ]; then
    if [ "$ownership" = source ]; then
      echo "Missing source Secret: $namespace/$name" >&2
      return 1
    fi
    return
  fi
  if ! printf '%s' "$existing" | jq -e --arg ownership "$ownership" --args '
    . as $secret |
    .type == "Opaque" and
    ($ownership == "source" or .metadata.labels["app.kubernetes.io/part-of"] == "tadoku-dev") and
    all($ARGS.positional[]; $secret.data[.] | type == "string" and length > 0 and (@base64d | length > 0))
  ' "$@" >/dev/null 2>&1; then
    echo "Refusing bootstrap: $namespace/$name has unexpected ownership or missing/invalid required data keys." >&2
    return 1
  fi
}

# Validate all existing destinations before the first write, including runtime
# keys we preserve. Namespace ownership alone does not authorize replacing a Secret.
check_secret tdk-dev-tadoku-api tadoku.tadoku-dev-db.credentials.postgresql.acid.zalan.do destination username password
check_secret tdk-dev-data tadoku.tadoku-dev-db.credentials.postgresql.acid.zalan.do source username password
check_secret tdk-dev-data tadoku-owner.tadoku-dev-db.credentials.postgresql.acid.zalan.do source username password
check_secret tdk-dev-tadoku-api tadoku-owner.tadoku-dev-db.credentials.postgresql.acid.zalan.do destination username password
check_secret tdk-dev-oathkeeper dev-oathkeeper-jwks destination jwks.json
check_secret tdk-dev-oathkeeper dev-oathkeeper-authz destination token
check_secret tdk-dev-tadoku-api dev-oathkeeper-authz destination token

copy_secret() {
  local source_namespace="$1" destination="$2" name="$3"
  [[ -n $execute ]] || { echo "Dry run: would copy $source_namespace/$name to $destination"; return; }
  # Pipeline stays in memory; neither credentials nor kubectl annotations enter Git.
  kube -n "$source_namespace" get secret "$name" -o json |
    jq --arg namespace "$destination" --arg approved "$approved_by" '{apiVersion:"v1",kind:"Secret",type:.type,data:.data,metadata:{name:.metadata.name,namespace:$namespace,labels:{"app.kubernetes.io/part-of":"tadoku-dev"},annotations:{"tadoku.app/bootstrap-approved-by":$approved}}}' |
    kube apply --server-side --field-manager=tadoku-dev-bootstrap -f -
}

copy_secret tdk-dev-data tdk-dev-tadoku-api tadoku.tadoku-dev-db.credentials.postgresql.acid.zalan.do
copy_secret tdk-dev-data tdk-dev-tadoku-api tadoku-owner.tadoku-dev-db.credentials.postgresql.acid.zalan.do

create_runtime_secret() {
  local namespace="$1" name="$2" purpose="$3"
  # A missing Secret is distinct from a failed API request; never rotate on error.
  local existing
  existing=$(kube -n "$namespace" get secret "$name" --ignore-not-found -o name)
  if [ -n "$existing" ]; then return; fi
  [[ -n $execute ]] || { echo "Dry run: would create $namespace/$name"; return; }
  node - "$namespace" "$name" "$purpose" "$approved_by" <<'JS' | kube create -f -
const crypto = require('node:crypto')
const [namespace, name, purpose, approvedBy] = process.argv.slice(2)
let data
if (purpose === 'jwks') {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const key = { ...privateKey.export({ format: 'jwk' }), alg: 'RS256', use: 'sig', kid: crypto.randomUUID() }
  data = { 'jwks.json': JSON.stringify({ keys: [key] }) }
} else {
  data = { [purpose]: crypto.randomBytes(32).toString('hex') }
}
process.stdout.write(JSON.stringify({ apiVersion: 'v1', kind: 'Secret', type: 'Opaque', metadata: { namespace, name, labels: { 'app.kubernetes.io/part-of': 'tadoku-dev' }, annotations: { 'tadoku.app/bootstrap-approved-by': approvedBy } }, stringData: data }))
JS
}

create_runtime_secret tdk-dev-oathkeeper dev-oathkeeper-jwks jwks
create_runtime_secret tdk-dev-oathkeeper dev-oathkeeper-authz token
copy_secret tdk-dev-oathkeeper tdk-dev-tadoku-api dev-oathkeeper-authz
[[ -n $execute ]] || { echo 'Dry run: nothing was written; rerun with --execute.'; exit 0; }
echo 'Development credentials are present; existing signing/session keys were preserved.'
