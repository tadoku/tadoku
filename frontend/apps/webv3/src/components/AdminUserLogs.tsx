import { useQuery } from '@tanstack/react-query'
import { Link, getRouteApi, useRouterState } from '@tanstack/react-router'
import { Button, EmptyState, Flash, Pagination, SectionHeading, StatusTag, Surface, cn, entryLink, listFooter, metaLine } from 'paper-ui'
import { Fragment } from 'react'
import { userLogsPageSize, userLogsQuery, type UserLog } from '../lib/admin-users'
import { countLabel, formatDate, logDay, numberFormat, pointsUnit, scoreFormat } from '../lib/format'
import { useLinks } from '../lib/links'
import { stringifySearch } from '../lib/search'
import { ActivityName } from './ActivityName'
import { LogDescription } from './LogDescription'
import { logText } from './log-text'
import { LogTags } from './LogEntries'
import { LiveStatus } from './StatusViews'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/admin/users')

/**
 * The Logs tab: a user's logs, newest first, each linking to its public page, with deleted ones in place but muted,
 * tagged and named in full without that link, as the website no longer shows them. Descriptions are plain text, so a
 * link in one never opens.
 */
export function AdminUserLogs({ id, page }: { id: string; page: number }) {
  const { q, page: listPage } = route.useSearch()
  const pathname = useRouterState({ select: state => state.location.pathname })
  const logs = useQuery(userLogsQuery(id, page))
  const pageHref = (target: number) => `${pathname}${stringifySearch({
    ...(q ? { q } : {}),
    ...(listPage ? { page: listPage } : {}),
    ...(target > 1 ? { tabPage: target } : {}),
  })}`

  const loading = !logs.isError && !logs.data

  return (
    <Surface as="section" aria-labelledby="admin-user-logs" className="grid gap-4 p-record-inset">
      <SectionHeading level={2} id="admin-user-logs" title="Logs" />
      <LiveStatus message={loading ? 'Loading logs' : undefined} />
      {logs.isError || logs.data?.ok === false ? (
        <Flash
          variant="danger"
          action={<Button variant="outline" loading={logs.isFetching} onClick={() => void logs.refetch()}>Try again</Button>}
        >
          Couldn’t load this user’s logs.
        </Flash>
      ) : !logs.data ? (
        <div aria-busy="true">
          <LogList rows={skeletonRows} />
        </div>
      ) : logs.data.data.logs.length > 0 ? (
        <>
          <LogList rows={logs.data.data.logs} />
          <LogPager page={logs.data.data.page} shown={logs.data.data.logs.length} total={logs.data.data.total} pageHref={pageHref} />
        </>
      ) : logs.data.data.total > 0 ? (
        <EmptyState
          headingLevel={3}
          title="This page is past the end of the logs"
          description={`This user has ${countLabel(logs.data.data.total, 'log')}.`}
          actions={<AppLink href={pageHref(1)} className="text-link hover:text-link-hover">Back to first page</AppLink>}
        />
      ) : (
        <EmptyState headingLevel={3} title="No logs yet." />
      )}
    </Surface>
  )
}

type Row = UserLog | { id: string; skeleton: true }

const skeletonRows: Row[] = [1, 2, 3].map(index => ({ id: `skeleton-${index}`, skeleton: true }))

/** A placeholder bar in a loading row. */
const bar = <span aria-hidden="true" className="inline-block h-3 w-16 rounded-pill bg-rule align-middle" />

/** The logs, or loading rows, each as the public list's entry beside its score, under when it was logged. */
function LogList({ rows }: { rows: Row[] }) {
  return (
    <ol aria-label="Log entries" className="m-0 grid list-none divide-y divide-rule border-y border-rule p-0">
      {rows.map(log => 'skeleton' in log
        ? <li key={log.id} className="grid gap-2 py-3">{bar}{bar}</li>
        : <LogRow key={log.id} log={log} />)}
    </ol>
  )
}

function LogRow({ log }: { log: UserLog }) {
  const links = useLinks()
  const name = log.nsfwDescription || log.descriptionCode === null ? log.name : logText(log.name, log.descriptionCode)
  const day = logDay(log.createdAt)

  return (
    <li className={cn('grid grid-cols-content-end items-start gap-x-4 py-3', log.deleted && 'text-muted')}>
      <div className="min-w-0">
        <p className="m-0 mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-metadata text-muted">
          {log.deleted ? <StatusTag>Deleted</StatusTag> : null}
          <span>Logged <time dateTime={day}>{formatDate(day)}</time></span>
        </p>
        {log.deleted
          ? <span className="font-semibold leading-150 wrap-anywhere">{name}</span>
          : <Link className={entryLink({ clamp: true })} to="/logs/$logId" params={{ logId: log.id }}>{name}</Link>}
        <p className={metaLine({ className: 'flex flex-wrap gap-x-3' })}>
          <span className="whitespace-nowrap">{log.language}</span>
          <ActivityName activity={log.activity} />
          {log.amount ? <span className="whitespace-nowrap">{log.amount}</span> : null}
        </p>
        <LogTags tags={log.tags} />
        {log.nsfwDescription ? (
          <p className="mb-0 mt-2.5 max-w-measure-note text-sm leading-170 wrap-anywhere">
            <LogDescription log={{ tags: log.tags, language: { code: log.descriptionCode }, description: log.nsfwDescription }} />
          </p>
        ) : null}
        {log.contests.length ? (
          <p className={metaLine({ className: 'wrap-anywhere' })}>
            Submitted to{' '}
            {log.contests.map((contest, index) => (
              <Fragment key={contest.id}>
                {index ? ', ' : null}
                <AppLink className="text-link hover:text-link-hover" href={links.contest(contest.id)}>{contest.title}</AppLink>
              </Fragment>
            ))}
          </p>
        ) : null}
      </div>
      <p className="m-0 whitespace-nowrap text-end font-bold tabular-nums">
        {scoreFormat.format(log.score)} <small className="text-metadata font-regular text-muted">{pointsUnit(log.score)}</small>
      </p>
    </li>
  )
}

function LogPager({ page, shown, total, pageHref }: { page: number; shown: number; total: number; pageHref: (page: number) => string }) {
  const first = (page - 1) * userLogsPageSize + 1
  const pages = Math.ceil(total / userLogsPageSize)
  const footer = listFooter()
  return (
    <div className={footer.root()}>
      <p className={footer.summary()}>{numberFormat.format(first)}–{numberFormat.format(first + shown - 1)} of {countLabel(total, 'log')}</p>
      {pages > 1 ? <Pagination label="Log pages" totalPages={pages} currentPage={page} getHref={pageHref} renderLink={renderLink} compact /> : null}
    </div>
  )
}
