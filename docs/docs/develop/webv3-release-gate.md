---
title: Webv3 release gate
description: Which API revision the Webv3 release gate tests, and its runner and credentials.
---

# Webv3 release gate

Read this when a Webv3 release is blocked, when you run a gate dry run, or when you change `.github/workflows/build-frontend-webv3.yaml`, `scripts/webv3-release-gate.sh`, `scripts/webv3-release-gate-checks.sh` or the gate's runner. `scripts/webv3-release-gate.sh --help` and
`.github/workflows/build-frontend-webv3.yaml` describe what the gate runs, its
dry runs and how to release a blocked commit.

## Which revision is released

A waiting push can be older than another push it replaced. Before publishing,
the surviving run compares the frontend, gate script and Webv3 workflows with
main. If any changed, it dispatches a fresh build on main with `rebuild` enabled
and leaves the tags alone. That build must pass the same gate.

Leave `rebuild` off to check the existing candidate. A dry run cannot rebuild.
Retries reuse the image from the first attempt. Rechecks have their own queue
so they cannot replace a waiting build. Publication and promotion share one
lock across both queues. Each gate job reports its own tested digest.
Promotion requires all four to match the published digest and `latest`,
even when only one shard runs again.

If a fetch or dispatch fails before publication, a retry has no new image to
check. Run the workflow on main with `rebuild` on, `dry_run` off and
`force_failure` off. Invalid rebuilds stay out of the build queue.

## Development image pin

While publish builds, each gate job prepares its browsers and deploys
both lanes, including the route and Authv2 checks. Once this
attempt lists a successful publish, the gate reads the mode and digest
from the run's `webv3-candidate` artifact. **Re-run failed jobs** reuses
the original artifact. After it expires in seven days, re-run all jobs.
A failed publish blocks the gate. A handoff skips testing. Both trigger cleanup.

For a new build, shard 1 fetches the manifest by digest from GHCR before
sending the signed notice to Image Updater. It retries every five seconds
for up to two minutes while deployment continues. If GHCR still cannot
serve the manifest, the gate fails without sending a notice. The optional
`/run/secrets/webv3-image-hook/ghcr` key belongs to this runner pool.
The updater reads the current `latest` digest from GHCR. Its Git push
fails when a Tadoku merge lands at the same moment, and only its regular
poll, two minutes later, retries it. So until
`k8s/dev/base/kustomization.yaml` on main pins the candidate, the shard
sends the notice again every 20 seconds, four notices at most, in the
background. `notice.log` in the shard's evidence records each attempt. The
regular poll still covers a missing key or an unreachable updater.

Rechecks and dry runs do not notify. An accepted notice never passes the
gate. After deployment, `await` records the settled candidate pods for
each lane. The 35-minute deploy timeout covers setup, publication and
both lanes' base waits. The gate verifies the same pods after the suite.

## Production tag and rollout checks

After tagging `prod`, the promote job reads the tag back with
`scripts/webv3-release-gate.sh tagged` until it names the tested digest. GHCR
can serve the previous manifest for a while after a push, so the job retries for
up to two minutes. A different or unreadable digest after that fails the job.

GitHub notifies Image Updater when the tag is pushed, so the updater can read
the previous digest in the same window. This job cannot notify it again; the
updater's periodic reconciliation picks up the new digest.

The promote job then runs `scripts/webv3-release-gate.sh serving`. Each new
image includes its unique build run ID in `/webv3-release.txt`. The check
reads that file from the tested digest, so a rebuild of the same commit
cannot pass on the previous image. A recheck uses the original build ID.

The production Service routes to ready pods. Through `https://tadoku.app`,
the job checks the build ID, the `/healthz` response and a guest redirect
from the admin contest page to login. It has no Kubernetes credentials.
It requires nine consecutive passes five seconds apart because the first
render once stalled for 33 seconds after readiness passed.

A miss restarts the count. After 60 attempts or the job timeout, check
the production image pin and pod readiness. The tag has already moved.
A failed check does not roll it back.

## API revision

The suite and the branch tenant's API come from the workflow's revision, which
can be newer than the commit that built `latest`. Production may still run an
older API, so a Webv3 change that needs an API change production does not have
yet can pass the gate.

## Runner and credentials

The gate drives dev-cli in the Tadoku development namespaces of the shared
homelab production cluster (`homelab-talos-prod`) and opens branch hosts that only
the homelab reaches. The `tadoku-release-gate` runner set is defined in the
homelab repository's runner runbook: it admits only this workflow's runs from
`main`, runs no Docker daemon and has limited egress.

Each node keeps the runner set's `$BAZELISK_HOME` across jobs. Besides
Bazel's repository cache, the gate keeps the pinned dev-cli binary there under
`dev-cli/<version>/dev`, so a gate on that node skips the Actions cache
download. Nothing checks that copy; like the repository cache, it is safe only
because no other workflow can write the directory.

The runner set mounts `kubeconfig` and `fixtures.env` for the whole job, so any
step could read them; scoping `KUBECONFIG` only prevents accidental use. The
real limit is that the ServiceAccount, which the homelab repository defines, is
namespaced, with no Secrets and no `pods/exec`. It can
create branch ListenerSets and certificates in `tdk-dev-routing`; the platform
admission policy protects the canonical routes and limits certificate requests
to branch hostnames.

## Branch setup

The gate runs `dev up` again when the API server reports `failed calling
webhook`, at most twice and 30 seconds apart. The certificate admission webhook
was restarting, and the API server stored nothing from that write. Before
each retry, the gate saves the failed attempt's output in `dev-up-failed-<n>.log`.
The last attempt stays in `dev-up.log`, even if it fails. Any other setup
failure fails the shard at once.

## Shard balance

Each of the four gate jobs runs two lanes at once (`GATE_LANES: 2`), so the
suite runs as eight shards. A lane runs its shard's whole spec files against
its own branch tenant and keeps its evidence in a directory named after the
shard. Two lanes on a runner's two cores finished in about the time of one
alone. `frontend/apps/webv3/e2e/release-gate-shards.jq` places the longest file
first onto the least loaded shard, using the seconds in
`release-gate-weights.json` next to it. A file without a recorded time counts
as the median file. When the shards of a release finish far apart, refresh
the times from a release whose gate passed on the first attempt:

```sh
gate=$(mktemp -d)
gh run download <run-id> -R tadoku/tadoku -p 'webv3-release-gate-1-*' -D "$gate"
jq -s '[.. | objects | .specs[]? | {file, ms: ([.tests[].results[].duration] | add)}]
  | group_by(.file) | map({(.[0].file): ([.[].ms] | add / 1000 | round)}) | add' \
  "$gate"/*/*/playwright/results.json >frontend/apps/webv3/e2e/release-gate-weights.json
```

## Failure evidence

Compare `api-before.json` and `api-after.json` for changes to the branch API
pod's UID, readiness and restart count. If the suite starts but fails or
writes no verdict, the gate also requests timings since the start of that
lane's suite, before asking Devboard to remove the branch.

- `api-timings.json` records completion times and durations in nanoseconds
  for branch API requests.
- `webv3-timings.json` records the same fields for the development base's
  `slow_request` and `slow_upstream` events, plus the event type.

The files contain only those fields. An empty array means no matching
records came back. A failed log request produces `null` and a warning.
The gate still requests cleanup.

## Branch cleanup

After the suite and digest check, each shard asks Devboard to run
`dev down --headless`. The request is a `teardown-<route>` ConfigMap in
`tdk-dev-routing`, owned by this attempt's lifecycle marker. The gate records
the request in `teardown-request.log` and can promote without waiting for the
Job. A failed test still blocks promotion and requests cleanup.

Devboard runs outside Actions. It checks every 15 seconds and retries when
the Job has expired but the marker remains. If a runner disappears before
handoff, Devboard picks up the branch after two hours. Keep the gate timeout
below that. A failed deployment still runs `dev down` from the checkout
because dev-cli may not have recorded the teardown hooks yet.

Check the route on [Devboard](https://devboard.apps.lab) or inspect its Job
in the `devboard-system` namespace on `homelab-talos-prod`. See the
[Devboard runbook](https://github.com/antonve/homelab/blob/main/docs/runbooks/devboard.md#webv3-gate-cleanup).

## Shared development gate

The shared gate is experimental. The branch gate still decides promotion.
The scripts in `scripts/dev/webv3-gate/` use only the Homelab Talos context.
The caller must run on main with the repository's development gate identity,
a checkout and a frozen frontend install. Run each command from the repository
root, prefixing its path with `scripts/dev/webv3-gate/`. Keep the kubeconfig out of
the browser processes.

1. Set `CANDIDATE` to the Webv3 manifest digest and run `images.sh` with an
   evidence directory. It builds the API, worker and tenant utility from
   the checked-out revision and verifies each development registry digest.
2. Run `node gate-lease.mjs acquire` with Actions read access. The Lease
   records the workflow attempt, revision and candidate. A contender waits
   for release or confirmation from GitHub that the previous attempt ended.
   An unreadable owner or changed release input stops preparation.
3. Run `node environment.cjs prepare` with the same directory. It stops the
   previous gate processes, waits for their live Pods and any earlier reset Job,
   then resets all six test tenants. A failed reset leaves the gate stopped.
   The command records the ready Pods, container IDs and image digests in
   `gate.json`. Pass the evidence directory unchanged to each test job.
4. Run `node environment.cjs verify` with that directory before and after
   testing. A replaced Pod, restarted container, changed digest, different
   lease owner or missing replica invalidates the result.
5. Once all jobs have stopped using the gate, the owning attempt runs
   `node gate-lease.mjs release`. If a runner disappears, leave the Lease
   in place. The next run compares its resource version before takeover.
