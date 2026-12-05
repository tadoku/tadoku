# Renders a recovery Job from the failed migration Job; scripts/ops/migration-incident render-job passes the arguments.
. as $job
| [.spec.template.spec.initContainers[]?, .spec.template.spec.containers[] | select(.name == "migrate")][0] as $m
| ($m.args // [] | index("-source")) as $i
| (if $i == null then error("the failed Job has no -source") else $m.args[$i + 1] end) as $source
| ($m.env // []) as $env
| ({inspect: {image: $image, command: ["/migrate-recovery"], args: ["-source", $source, "inspect"], env: $env},
    force: {image: $image, command: ["/migrate-recovery"], env: $env, args: ["-source", $source, "-expected-version", $expected,
      "-target-version", $target, "-confirm-target-version", $confirm, "force"]},
    migrate: {image: $image, command: ["/migrate"], args: ["-source", $source, "up"], env: $env}}[$kind]
   // {image: $psql, command: ["/bin/sh", "-ec", $script],
        env: (($env | map(.name |= sub("^POSTGRES_(?<k>HOST|PORT|DATABASE|USER|PASSWORD|SSLMODE)$"; "PG\(.k)")))
          + if $kind == "repair" or $kind == "check" then [{name: "INCIDENT_SQL", value: ($sql | gsub("\\$"; "$$"))}] else [] end)}) as $c
| {apiVersion: "batch/v1", kind: "Job",
   metadata: {generateName: "tadoku-api-migration-\($kind)-", namespace: $job.metadata.namespace,
     labels: {"app.kubernetes.io/name": "tadoku-api-migration-recovery"}},
   spec: {backoffLimit: 0, activeDeadlineSeconds: 3600, template: {
     metadata: {labels: ($job.spec.template.metadata.labels // {} | with_entries(select(.key | test("job-name|controller-uid") | not)))},
     spec: ({automountServiceAccountToken: false, restartPolicy: "Never",
       containers: [{name: $kind} + $c + ($m | {envFrom, resources, securityContext} | with_entries(select(.value != null)))]}
       + ($job.spec.template.spec | {imagePullSecrets, securityContext} | with_entries(select(.value != null))))}}}
