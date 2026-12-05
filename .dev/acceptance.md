# Supported development acceptance (development cluster only)

Run these gates for changes to routing or synchronization, and before
publishing a dev-cli release. Record the source and CLI revision, exact command,
owner, route, full tenant key, Pod UID and image, browser screenshot and result
with the PR evidence, never in Git and never with credentials or cookies.

## Failure modes and gates

1. Bazel discovery must not select unrelated apps: query reverse dependencies
   for a webv2-only file and shared `packages/ui` code. Expect webv2 only for
   both.
   A Webv3 file selects only Webv3; an authv2 file selects only authv2. Shared
   `packages/paper-ui` files select both.
2. Render `kubectl --context homelab-talos-dev kustomize k8s/dev/base`. Validate with
   kubeconform. Verify the canonical account route on Envoy with Lab CA TLS
   and the configured hostname.
3. Base: use a fresh browser profile to log in through account.tadoku.dev.lab
   with a synthetic development account, follow its return URL, and load Webv3's `/admin`.
   Reject attempted requests to production Tadoku hosts.
4. From a fresh branch with a source-only change, run `dev doctor`, then
   `dev up --owner <unique-owner>`. Confirm only the affected app starts.
   Open `dev url --host account.tadoku.dev.lab /login`, or for a Webv3 change
   `dev url --host next.tadoku.dev.lab /admin`, and use that URL below.
   Verify selected backend headers with no selection cookies, and a base host
   still seeing base. Open both owners’ branch hosts in one profile; each must
   select its own backend. Webv3's `/admin` must call the matching branch app API host.
   Send `X-Dev-Branch` naming the other owner's route to each branch host; the
   host's own branch must still serve and persist the request.
   Keep real authentication: no mocked auth or bypass.
5. Change a visible application string again while the same loop runs. Verify
   browser HMR without navigation/state loss and unchanged Pod UID/image.
   Check source deletion/dependency sync where applicable; surface sync errors.
6. Verify failed Go compilation preserves the old process and corrected source
   recovers. Record five warm samples including all outliers: frontend p95 ≤2s,
   backend edit-to-ready/response p95 ≤10s, alongside local/cluster pressure.

A worker-only source edit must refresh only the worker process; an API-only edit
must leave the worker Pod UID and process unchanged. `dev status` and
`dev logs tadoku-worker` must work, but no worker route or URL may be created.

## Tenant lifecycle gates

Before startup, confirm the shared base has clean migrations, only canonical
tenant `tadoku/prod`, tenant RLS, scoped unique indexes, the current tenant-aware
API/worker, marked Dev Admin/Reader fixtures and the owner Secret. Do not
reseed the shared base just to make a branch check pass.

Snapshot the ordered `pg_database` names and canonical per-table counts before
the run. Run the following through an authorized owner-role connection, with
psql variable `tenant=tadoku/prod`; record the command and output without its
credentials:

```sql
select format(
  'select %L as table_name, count(*) as rows from %I.%I where tenant = %L',
  table_name, table_schema, table_name, :'tenant'
)
from information_schema.columns
where table_schema = 'public' and column_name = 'tenant'
order by table_name
\gexec
```

Use the same query with each full branch tenant key for cleanup evidence. Set
up any authorized canonical job fixture before the baseline, or trace an
existing canonical job, so worker proof does not add canonical rows during
this run. Keep unrelated canonical writes outside the count boundary.

1. **Frontend-only writes.** On a branch with only a webv2 source change, run
   `dev up --owner <owner-a>` without task flags. Record route A and tenant
   `tadoku/<route-a>`. Prove no new database, no database dependency Job and no
   API/worker overlay. Select the main-host link and sign in through the real
   fixture login. Create a uniquely named log through the browser, reload it
   and verify its stored `logs.tenant` equals A's full key. Its API backend may
   be the base; `X-Dev-Selected` must name A. Verify the branch leaderboard and
   that canonical and another tenant's results remain unchanged.
2. **Separate owners.** Start the same Git branch for owner B, using a separate
   browser profile. Record its distinct route and tenant, select B's main-host
   link, and use the same fixture identity. A's log ID must return 404 for B;
   B's seeded data remains readable. Do not substitute another tab in A's
   profile for an independent profile.
3. **Worker ownership.** Start an API branch and confirm its paired worker,
   shared database and full `API_BRANCH` / `WORKER_BRANCH` key. Verify the
   `(tenant, component='tadoku-worker')` override exists before the branch
   worker starts. Trigger a branch write and prove its job completes on the
   branch worker using job ID, persisted tenant and scoped worker logs. Prove a
   canonical job completes on the base worker and that branch processing does
   not invalidate canonical caches. Frontend-only A has no override and its
   jobs complete on the base worker.
4. **Open admission.** With the main hostname selected for the branch, the
   same readable API operation must return 200 anonymously and for Dev
   Reader and Dev Admin. Record `X-Dev-Selected` on each actual API response.
   Admin inherits the canonical parent's administrator permit. Do not inject
   identities or bypass login.
5. **In-flight teardown.** Queue jobs through frontend-only A, then immediately
   run `dev down --owner <owner-a>` while work is due or in flight. Prove the
   base API/worker remain Ready and the base worker remains healthy after the
   tenant's jobs cascade away. Record the queue state, teardown result and
   readiness. A failed teardown must retain its marker for diagnosis and retry.
6. **Complete cleanup.** After down, prove all owned overlays and pods are gone,
   the worker override and tenant row are absent, and the counting query
   returns zero for every tenant-owned table, including
   `permission_relationships`. Through a scoped port-forward, Flipt
   `GET /api/v2/environments/test/namespaces/tadoku_<route>` must return 404.
   Run a scoped Valkey scan; it must find no keys:

   ```sh
   kubectl --context homelab-talos-dev -n tdk-dev-data exec deploy/valkey -- \
     valkey-cli --scan --pattern 'tenant:tadoku/<route>:*'
   ```

   Confirm disposable Jobs and the lifecycle marker are removed last, another
   owner's route remains available, deleted branch hosts return 404 and the base
   host stays available with canonical providers unchanged. Keep tuple lists, key scans and status
   codes in the report; do not replace them with a summary assertion.
7. **Expiry cleanup.** Use an external override configuration with `ttl: 2m`
   and a new owner. Run `dev up --no-watch`, record its expiry, and let that
   owned route expire without a heartbeat. `dev status` must report
   `teardownPending` without running its hooks. Inventory expired routes before
   `dev cleanup`, which can affect other owners, then run cleanup with
   compatible task configuration. Repeat every cleanup check in gate 6 for
   this route; no extra soak is required beyond actual expiry.
8. **Canonical preservation.** Tear down remaining owned fixtures, repeat the
   canonical count query and database-name inventory, and compare them to the
   baseline. Every per-table count and database name must match. Also record
   `select count(*) from pg_database where datname ~ '^tadoku-'`; it must be
   unchanged across the run. Confirm canonical tenant/provider state and the
   base API/worker remain healthy.

All eight gates must pass with inspectable evidence. If provider teardown
fails, retain the marker and tenant row, inspect the recorded task output and
retry. Never force-delete a lifecycle marker, task Lease or database to make
cleanup appear complete.

## Migration branch gates

Use an uncommitted scratch migration on an owned local branch; never merge it
or run it against the shared base. Record the base migration version and
database-name inventory before startup.

1. Run `dev up --owner <owner> --service tadoku-api`. Require `profile=isolated-database`, the paired API/worker and the same
   resolved `tadoku-<route>` database and `tadoku/<route>` tenant. The database
   dependency, migration and tenant hooks must complete before startup.
2. Query the isolated database through an authorized owner connection. Require
   owner `tadoku_owner`, marker `dev-cli branch database route=<route>`, clean
   `schema_migrations` at the scratch version, and its registered test tenant.
   Prove non-owner runtime DML/sequence access and denied DDL/migration-table
   writes. Create and reload a browser log; verify its tenant and ID exist in
   this database and not in the base. Shared schema/version and canonical
   per-table counts must remain unchanged.
3. Remove only the owned scratch file while the route remains active. Rerun up;
   require the profile-switch refusal and `run dev down first`, with no new
   lifecycle task or overlay mutations. The marker must retain its original
   profile and resolved database.
4. With the scratch file still absent, run `dev down --owner <owner>`. It must
   use the recorded isolated database, remove its tenant/override and cascading
   rows, clear Valkey keys, return Flipt namespace 404, and
   remove owned overlays and marker. Reuse tenant gate 6's exact commands with
   the count query connected to the isolated database. The marked database and
   scratch schema remain retained; never drop it as verification cleanup.
5. Run ordinary up for the same owner and require `profile=default` with
   `DATABASE=tadoku`, then normal down. The retained database must remain,
   canonical rows/schema/providers must match baseline, and the base API/worker
   must remain Ready. Include the retained name in any later removal inventory;
   that requires separate exact-name approval.

Keep the database owner, marker and version, persisted log, refusal output and
cleanup scans with the PR evidence.

## Email renderer

Run `dev up --owner <owner> --service tadoku-email --service tadoku-worker`.
The tadoku-email overlay must become Ready through `/healthz`. From the branch
worker Pod, `/healthz` on the email Pod IP must return 200; from the branch API
Pod it must time out. Delete the email Pod: dev-cli must log
`tadoku-email: synced` and report healthy sync.

After any down, the branch URL must stop serving and its HTTPRoutes,
ListenerSet, Certificate and TLS Secret must be gone. Run browsers with Lab CA
trust; report any TLS verification bypass.
