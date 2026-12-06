# Production-like cluster, Argo CD and Secret fixtures for scripts/ops/migration-incident_test.sh, which sources
# this file with STUB, port, database and failed_image set.

secret() { jq -n --arg key "$1" '{name: ("POSTGRES_" + ($key | ascii_upcase)), valueFrom: {secretKeyRef: {name: "tadoku-planetscale-admin", key: ("postgres-" + $key)}}}'; }
jq -n --arg port "$port" --arg db "$database" \
  '{"tadoku-planetscale-admin": {"postgres-host": "127.0.0.1", "postgres-port": $port, "postgres-database": $db, "postgres-sslmode": "disable", "postgres-user": "postgres", "postgres-password": "postgres"}}' \
  >"$STUB/secrets.json"
jq -n --arg image "${failed_image%@*}:prod" --argjson env "$(for k in host port database sslmode user password; do secret $k; done | jq -s .)" \
  '{apiVersion: "batch/v1", kind: "Job", metadata: {name: "tadoku-api-migrate", namespace: "tdk-prod-tadoku-api"},
    spec: {backoffLimit: 0, template: {metadata: {labels: {"job-name": "tadoku-api-migrate", app: "tadoku-api-migrate"}},
      spec: {restartPolicy: "Never", containers: [{name: "migrate", image: $image, command: ["/migrate"], args: ["-source", "file:///migrations", "up"], env: $env}]}}},
    status: {failed: 1}}' >"$STUB/cluster/jobs/tadoku-api-migrate.json"
echo 'migrate: up: Dirty database version 78. Fix and force version.' >"$STUB/cluster/logs/tadoku-api-migrate.log"
jq -n --arg id "$failed_image" '{items: [{metadata: {name: "tadoku-api-migrate-x", labels: {"job-name": "tadoku-api-migrate"}}, status: {phase: "Failed", containerStatuses: [{name: "migrate", imageID: $id}]}}]}' >"$STUB/cluster/pods.json"
echo '{"items": [{"metadata": {"name": "tadoku-api"}, "spec": {"replicas": 2}, "status": {"replicas": 2, "availableReplicas": 2, "updatedReplicas": 2}}]}' >"$STUB/cluster/deployments.json"
echo '{"metadata": {"name": "tadoku-api"}, "spec": {"project": "tadoku", "destination": {"namespace": "tdk-prod-tadoku-api"}, "syncPolicy": {"automated": {"prune": true, "selfHeal": true}}},
  "status": {"sync": {"revision": "abc123"}, "operationState": {"phase": "Running", "syncResult": {"resources": [{"kind": "Job", "name": "tadoku-api-migrate", "hookPhase": "Failed"}]}}}}' >"$STUB/application.json"
cp "$STUB/application.json" "$STUB/application-fixture.json"
echo '{"metadata": {"name": "tadoku"}, "spec": {"syncWindows": [{"kind": "deny", "schedule": "0 2 * * *", "duration": "1h", "applications": ["tadoku-api"], "description": "nightly maintenance"}]}}' >"$STUB/project.json"
printf 'kind: Job\nmetadata:\n  name: tadoku-api-migrate\nspec:\n  template:\n    spec:\n      containers:\n        - name: migrate\n          image: %s\n' \
  "$failed_image" >"$STUB/manifests.yaml"
