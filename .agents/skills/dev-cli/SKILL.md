---
name: dev-cli
description: Run Tadoku branch overlays with dev-cli in the tdk-dev-* namespaces of the shared homelab-talos-prod cluster. Use for live service edits, tenant lifecycle tasks, links, status, logs and owner-scoped cleanup; use verify-tadoku for browser journeys and PR evidence, not production deployment.
---

# Develop with dev-cli

Run commands from the repository root. Read [Development environment](../../../docs/docs/develop/environment.md) for installation, deployable selection, routing and cleanup, and [Development data](../../../docs/docs/develop/development-data.md) for branch tenants. Read [`.dev/config.yaml`](../../../.dev/config.yaml) before using the shared cluster. Use `--context homelab-talos-prod` and `-n tdk-dev-<name>` on kubectl commands: that cluster is the shared homelab production cluster, and only its Tadoku development namespaces are yours. This skill does not grant cluster access or authorize changes to the shared base.

Never run dev-cli in production mode without an explicit instruction from the maintainer for that branch and command; see [Production branches](../../../docs/docs/develop/production-branches.md).

## Start the branch

1. Inspect Git status, branch and revision. Preserve existing work and check for a `dev up` loop belonging to this exact checkout. Fetch `origin/main` when available; record a stale base if fetching fails. Use a stable owner unique to this checkout, consistently with `--owner` or `DEV_OWNER`.
2. Check that `dev version` matches `.dev/dev-cli-version` (`scripts/dev/install-dev-cli.sh` installs it) and run `dev doctor`. Do not expose credentials or kubeconfigs.
3. Make the intended service edits before `dev up`: deployables are selected once at startup, so restart the loop if a later edit adds a service.
4. Run `dev up --owner <owner>` in a durable terminal without migration or seed task flags. Frontend-only writes use the branch tenant through the base API. Add `--service tadoku-api` only when changed API code needs an overlay. Never run `make dev-seed EXECUTE=1` automatically; it changes shared identities and base data. A bare `make dev-seed` is only a dry run.

A migration-only change selects no deployable; run
`dev up --owner <owner> --service tadoku-api` and follow
[Migration branches](../../../docs/docs/develop/development-data.md#migration-branches).

Keep the loop, owner, checkout and terminal handle together. Do not start another loop for the same checkout and route. Read loop errors, `dev status --owner <owner>` and `dev logs --owner <owner> <service>` before diagnosing a failed update.

## Open and inspect

Use the actual links printed by `dev up` or `dev url --owner <owner> [--host <host>] '/desired/path'`. Quote paths containing `?`, `&` or `#`; flags precede positional paths.

A printed URL does not prove the overlay is ready. Check status, then confirm actual frontend and API responses. Do not claim HMR from a source transfer or backend identity from an HTTP 200 alone. Use branch-host links for Webv3 admin or authv2 API writes and check `X-Dev-Selected` on the API response. For browser journeys and PR evidence, follow [verify-tadoku](../verify-tadoku/SKILL.md).

Reseed only your tenant with `dev task --owner <owner> tenant`. Do not manually clear a worker override while its worker is running.

## Hand off or clean up

If asked to leave the environment running, return its clickable links, owner, branch, checkout, loop handle, sync health, expiry and exact cleanup command. Otherwise run `dev down --owner <owner>` from the same checkout; Ctrl-C alone leaves overlays.

If teardown fails, read the task logs and retry down or cleanup. Never delete the lifecycle marker or task Lease to force cleanup, and do not delete shared resources or retained databases as routine cleanup.
