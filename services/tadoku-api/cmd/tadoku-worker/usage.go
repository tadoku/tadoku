package main

const overviewUsage = `usage: tadoku-worker [<command> [flags]]

Without a command, runs the worker. Run a command inside the worker container, where the binary is
/tadoku-worker: kubectl exec <worker pod> -- /tadoku-worker <command>. Commands connect with the container's
WORKER_POSTGRES_* settings, which name the non-owner runtime role, so row-level security applies. Each refuses
the owner role, which bypasses it.

  inspect       count and list jobs in one tenant or in every tenant
  deletions     follow filed account deletions in one tenant
  replay        replay a failed job after repairing its cause
  unsupported   release gate: no pending or running job has a type this worker does not register
  retire-check  retirement gate: a job type is drained and every replayable failure is decided

Run /tadoku-worker <command> --help for its procedure.
`

const inspectUsage = `usage: tadoku-worker inspect (--tenant <tenant> | --all-tenants) [--type <type> | --id <job-id>]

Counts jobs by tenant, type and state, as the runtime role in a read-only transaction. --tenant scopes it to
one tenant: production is tadoku/prod and a development branch is tadoku/<route>, so run it in the branch's
worker pod with your own tenant. --all-tenants counts every tenant; branch tenants share the queue, so a
version retirement counts them all.

With --type it also lists that type's jobs that are not completed, with attempts, due and lease times,
last_error, replay_of_id and payload. A type ending in "." matches every version, for example

  --type leaderboard.invalidate_contest.

With --id it shows that one job in any state instead, completed included.

An email.send.v1 payload holds the email ID; GET /emails/{id} returns that email's status and provider
message ID.
`

const deletionsUsage = `usage: tadoku-worker deletions --tenant <tenant> [--account <user-id>]

Lists filed account deletions that have not completed, as the runtime role in a read-only transaction, with
the state, attempts, last_error and replay_of_id of each account.delete.v1 or account.delete.v2 job.
A pending deletion has deletion_locked_at set and deleted_at empty. --tenant is the tenant the deletion was
filed in; production is tadoku/prod.

With --account it shows that account's deletion even after it completed, and the deletion's request and
completion audit events.
`

const replayUsage = `usage: tadoku-worker replay --tenant <tenant> --id <id> --actor <name> --reason <text>
       [--wait <duration>]

Inserts a pending job with the failed job's type and payload, linked to it by replay_of_id, as the runtime role
in the failed job's tenant. Repair the cause first. Only a failed job whose type this worker registers, with no
replay and nothing in its lineage pending, running or completed, can be replayed.

--wait polls the new job until it reaches completed, and fails when it fails or is still unfinished after the
duration, for example --wait 5m. Without --wait, follow it with tadoku-worker inspect until it completes.
`

const unsupportedUsage = `usage: tadoku-worker unsupported

Counts the pending, running and failed jobs in this worker's tenants whose type this worker does not register,
as its tadoku_worker_unsupported_* gauges do, and fails while any is pending or running.

Release gate for a new job version: release the worker that registers both versions before any producer emits
the new one, then release the producers. Once all intended producers emit the new version and the worker
processes both, this command must pass in the running worker.
`

const retireCheckUsage = `usage: tadoku-worker retire-check --type <type> [--decisions <file> | --decisions -]

Gates removing a job type's registration. Reads every tenant as the runtime role in a read-only transaction and
passes only when no job of the type is pending or running, and every failed job of the type that can still be
replayed (it has no replay, and nothing in its lineage is pending, running or completed) is in the decisions
file. Pending jobs include delayed retries and running jobs hold leases: let the worker drain them.

For each failure it lists, either repair the cause and replay it while the type is registered (a replay is a
job of the same type, so rerun this check until it finishes), or record a no-replay decision as a line
"<job id> <reason>" in the decisions file. Blank lines and lines starting with # are skipped. The worker
image has no shell, so pass the file on standard input with --decisions -, for example

  kubectl exec -i <worker pod> -- /tadoku-worker retire-check --type <type> --decisions - < decisions

The output lists each decided failure with its reason; keep it with the retirement's review.

Retire the type only when this passes, no current or supported rollback producer can emit it, and every
supported worker rollback can run every version that may be queued. Failed jobs stay as history; replaying one
later needs a worker that registers the type again.
`
