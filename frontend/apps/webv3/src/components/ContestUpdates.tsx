import { useQuery } from '@tanstack/react-query'
import { useHydrated } from '@tanstack/react-router'
import type { ImmersionContestView, ImmersionLog } from 'api-client'
import { Button, EmptyState, Flash, Modal, usePaperForm, useStore } from 'paper-ui'
import { useId, useState } from 'react'
import { contestLogsQuery, detachSchema, useDetachLog } from '../lib/contest-activity'
import type { LogFilters } from '../lib/contest-filters'
import { logName } from '../lib/format'
import type { LogFailure } from '../lib/logs'
import { useLinks } from '../lib/links'
import { useLoginUrl, viewerQueryOptions } from '../lib/session'
import { useContestActionSuccess } from './contest-action'
import { LogEntries } from './LogEntries'
type Contest = ImmersionContestView & { id: string }

/** A contest's updates tab: every participant's logs, newest first. */
export function ContestUpdates({ contest, page }: { contest: Contest; page: number }) {
  const links = useLinks()
  return (
    <section id="contest-activity" className="mt-6" aria-label="Activity">
      <ContestLogs contest={contest} page={page} pageHref={next => links.contestUpdates(contest.id, next)} showParticipant />
    </section>
  )
}

/**
 * A page of a contest's logs, optionally one participant's. Administrators, and a community contest's
 * owner, can remove a log from the contest; the API refuses anyone else.
 */
export function ContestLogs({ contest, userId, page, filters, pageHref, showParticipant = false }: {
  contest: Contest
  userId?: string
  page: number
  /** Only the logs these filters match. */
  filters?: LogFilters
  pageHref: (page: number) => string
  showParticipant?: boolean
}) {
  const { data: viewer } = useQuery(viewerQueryOptions())
  const logs = useQuery(contestLogsQuery({ contestId: contest.id, userId, page, filters }))
  const success = useContestActionSuccess()
  const moderatorId = viewer?.status === 'signed-in'
    && (viewer.role === 'admin' || (!contest.official && viewer.userId === contest.owner_user_id))
    ? viewer.userId
    : undefined

  if (!logs.data && !logs.isError) {
    return <p className="mb-0 mt-2 text-metadata leading-160 text-muted" role="status">Loading activity…</p>
  }
  if (!logs.data?.ok) {
    return (
      <EmptyState
        variant="plain"
        headingLevel={3}
        title="Could not load activity"
        actions={<Button variant="outline" loading={logs.isFetching} onClick={() => void logs.refetch()}>Try again</Button>}
      />
    )
  }

  // An empty filtered profile hides its Logs section but keeps the Activity heading.
  const targets = userId ? ['contest-profile-logs', 'contest-profile-activity'] : ['contest-activity']
  const onRemoved = () => success('Log removed from contest.', ...targets)

  return (
    <LogEntries
      logs={logs.data.data.logs}
      total={logs.data.data.total_size}
      page={logs.data.page}
      localPaging={userId ? { loading: logs.isPlaceholderData } : undefined}
      pageHref={pageHref}
      showParticipant={showParticipant}
      actions={moderatorId
        ? log => <RemoveFromContest key={moderatorId} log={log} contestId={contest.id} viewerId={moderatorId} onRemoved={onRemoved} />
        : undefined}
      empty={<EmptyState variant="plain" headingLevel={3} title="No activity yet" />}
    />
  )
}

/** The confirmation: a moderator gives a reason before a log leaves the contest. */
function RemoveFromContest({ log, contestId, viewerId, onRemoved }: {
  log: ImmersionLog
  contestId: string
  viewerId: string
  onRemoved: () => void
}) {
  const hydrated = useHydrated()
  const detach = useDetachLog()
  const [open, setOpen] = useState(false)
  const [failure, setFailure] = useState<LogFailure | null>(null)
  const form = usePaperForm({
    defaultValues: { reason: '' },
    onSubmit: async ({ value }) => {
      setFailure(null)
      const result = await detach({ viewerId, contestId, logId: log.id, reason: value.reason })
      if (!result.ok) {
        setFailure(result.reason)
        return
      }
      setOpen(false)
      onRemoved()
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const formId = useId()
  const name = logName(log)

  return (
    <Modal
      trigger={(
        // Muted until pointed at or focused: the row stays calm, and the confirmation names the consequence.
        // oxlint-disable-next-line paper/button-recipe -- A muted inline text action beside the row's metadata.
        <button
          type="button"
          aria-label={`Remove from contest: ${name}`}
          className="min-h-auto cursor-pointer border-0 bg-transparent p-0 text-sm font-regular text-muted no-underline hover:text-danger hover:underline focus-visible:text-danger disabled:cursor-default"
          disabled={!hydrated}
        >
          Remove
        </button>
      )}
      title="Remove log from contest"
      description={`${name} by ${log.user_display_name || 'Unknown user'}`}
      open={open}
      onOpenChange={next => {
        if (pending) return
        setOpen(next)
        setFailure(null)
        if (!next) form.reset()
      }}
      footer={{
        kind: 'custom',
        content: (
          <>
            <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" form={formId} variant="destructive" disabled={pending}>{pending ? 'Removing…' : 'Yes, remove it'}</Button>
          </>
        ),
      }}
    >
      <form.AppForm>
        <form.Form id={formId} className="min-w-0" aria-busy={pending}>
          <form.AppField name="reason" validators={{ onSubmit: ({ value }) => reasonError(value) }}>
            {field => <field.TextArea label="Reason" placeholder="e.g. Duplicate entry, incorrect data…" rows={4} required disabled={pending} />}
          </form.AppField>
          {failure ? <DetachFailure failure={failure} /> : null}
        </form.Form>
      </form.AppForm>
    </Modal>
  )
}

/** The reason the API accepts: 1 to 1,000 characters once trimmed. */
function reasonError(value: string) {
  if (detachSchema.shape.reason.safeParse(value).success) return undefined
  return value.trim() ? 'Keep the reason under 1,000 characters.' : 'Give a reason for removing this log.'
}

function DetachFailure({ failure }: { failure: LogFailure }) {
  const loginUrl = useLoginUrl()
  return (
    <Flash variant="danger" action={failure === 'signed-out' ? <a className="text-link hover:text-link-hover" href={loginUrl}>Log in</a> : undefined}>
      {detachFailures[failure]}
    </Flash>
  )
}

const detachFailures: Record<LogFailure, string> = {
  'signed-out': 'Your session ended, so the log was not removed. Log in and try again.',
  switched: 'You are now signed in as a different account, so the log was not removed. Reload the page.',
  'account-unavailable': 'We could not check your session, so the log was not removed. Try again in a moment.',
  forbidden: 'Your account cannot remove logs from this contest.',
  invalid: 'Give a reason under 1,000 characters.',
  'not-found': 'This log is no longer part of the contest. Reload the page.',
  deleting: 'Your account is being deleted.',
  unavailable: 'Failed to remove log. Reload the page to check whether it was removed.',
}
