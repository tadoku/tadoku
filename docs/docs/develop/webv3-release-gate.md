---
title: Webv3 release gate
description: Which API revision the Webv3 release gate tests, and its runner and credentials.
---

# Webv3 release gate

Read this when a Webv3 release is blocked, when you run a gate dry run, or when you change `.github/workflows/build-frontend-webv3.yaml`, `scripts/webv3-release-gate.sh` or the gate's runner. `scripts/webv3-release-gate.sh --help` and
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
lock across both queues. If the candidate changes during a recheck, the gate
blocks promotion.

If a fetch or dispatch fails before publication, a retry has no new image to
check. Run the workflow on main with `rebuild` on, `dry_run` off and
`force_failure` off. Invalid rebuilds stay out of the build queue.

## Development image pin

After publishing a new candidate, the first private gate shard sends a
signed package notice to Image Updater after checkout. The optional
`/run/secrets/webv3-image-hook/ghcr` key belongs to this runner pool.
The updater reads the current `latest` digest from GHCR. Its regular
poll covers a missing key, timeout or rejected notice.

Rechecks and dry runs do not notify. An accepted notice never passes the
gate. Every shard still waits for the candidate on the development pods
and verifies the same pods after the browser suite.

## Production tag check

After tagging `prod`, the promote job reads the tag back with
`scripts/webv3-release-gate.sh tagged` until it names the tested digest. GHCR
can serve the previous manifest for a while after a push, so the job retries for
up to two minutes. A different or unreadable digest after that fails the job.

GitHub notifies Image Updater when the tag is pushed, so the updater can read
the previous digest in the same window. This job cannot notify it again; the
updater's periodic reconciliation picks up the new digest.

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

The runner set mounts `kubeconfig` and `fixtures.env` for the whole job, so any
step could read them; scoping `KUBECONFIG` only prevents accidental use. The
real limit is that the ServiceAccount, which the homelab repository defines, is
namespaced, with no Secrets and no `pods/exec`. It can
create branch ListenerSets and certificates in `tdk-dev-routing`; the platform
admission policy protects the canonical routes and limits certificate requests
to branch hostnames.

## Branch setup

`deploy` runs `dev up` again when the API server reports `failed calling
webhook`, at most twice and 30 seconds apart. The certificate admission webhook
was restarting, and the API server stored nothing from that write. Before
each retry, the gate saves the failed attempt's output in `dev-up-failed-<n>.log`.
The last attempt stays in `dev-up.log`, even if it fails. Any other setup
failure fails the shard at once.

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

### Run a shadow check

On main, dispatch `build-frontend-webv3.yaml` with `shadow=true`,
`dry_run=true` and `rebuild=false`. The run reads the current candidate.
It cannot tag production. Normal pushes and rechecks still use the branch gate.

The preparation job pins the candidate, resets the six tenants and checks
each session cookie against all six API hosts. It publishes the identity
of the running workloads and a hash of Playwright's case list. The three
browser jobs each run two single-worker processes on distinct tenants.
Each process must discover the same cases and run exactly its assigned
files and projects. Files stay together. The assignment uses the median
duration per file from nine release runs and gives new files six seconds
until the next measurement. Specs importing the fault server run only in
odd slots so two Vite servers never write to the same checkout.

Inspect the `webv3-shadow` artifacts for the pin, the discovered and executed
cases and the reports. With `force_failure=true`, one slot must fail the
added spec. All other slots must finish. A shadow run leaves its Lease
in place until GitHub records the attempt as completed. The next attempt
checks that result before it takes ownership. To repeat a measurement,
dispatch a fresh run so all six slots start with a fresh seed.
