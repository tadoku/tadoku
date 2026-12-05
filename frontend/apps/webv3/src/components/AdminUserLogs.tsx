import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useRouterState } from '@tanstack/react-router'
import { Button, EmptyState, Flash, Pagination, SectionHeading, StatusTag, Surface, Table, cn, listFooter, type TableColumn } from 'paper-ui'
import { userLogsPageSize, userLogsQuery, type UserLog } from '../lib/admin-users'
import { countLabel, formatAmount, formatMinutes, numberFormat } from '../lib/format'
import { stringifySearch } from '../lib/search'
import type { ReactNode } from 'react'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/admin/users')

/**
 * The Logs tab: a user's logs, newest first, with deleted ones in place but muted and tagged. Descriptions are plain
 * text, so a link in one never opens. Narrower than the `panel` container, as beside the users list and the inspector or
 * on a phone, each log stacks as two lines.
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

  return (
    <Surface as="section" aria-labelledby="admin-user-logs" className="@container grid gap-4 p-record-inset">
      <SectionHeading level={2} id="admin-user-logs" title="Logs" />
      {logs.isError || logs.data?.ok === false ? (
        <Flash
          variant="danger"
          action={<Button variant="outline" loading={logs.isFetching} onClick={() => void logs.refetch()}>Try again</Button>}
        >
          Couldn’t load this user’s logs.
        </Flash>
      ) : !logs.data ? (
        <div aria-busy="true">
          <LogTable rows={skeletonRows} />
          <LogList rows={skeletonRows} />
        </div>
      ) : logs.data.data.logs.length > 0 ? (
        <>
          <LogTable rows={logs.data.data.logs} />
          <LogList rows={logs.data.data.logs} />
          <LogPager page={page} shown={logs.data.data.logs.length} total={logs.data.data.total} pageHref={pageHref} />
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

const utcDay = (timestamp: string) => new Date(timestamp).toISOString().slice(0, 10)

function amountOf(log: UserLog) {
  const values = []
  if (log.unitName) values.push(formatAmount(log.amount, log.unitName))
  if (log.durationSeconds !== undefined) values.push(formatMinutes(log.durationSeconds))
  return values.join(' · ')
}

/** A placeholder bar in a loading row's cell. */
const bar = <span aria-hidden="true" className="inline-block h-3 w-16 rounded-pill bg-rule align-middle" />

const cell = (render: (log: UserLog) => ReactNode) => (row: Row) => 'skeleton' in row ? bar : render(row)

const columns: TableColumn<Row>[] = [
  { id: 'date', header: 'Date (UTC)', width: '8rem', cell: cell(log => <time dateTime={log.createdAt}>{utcDay(log.createdAt)}</time>) },
  { id: 'activity', header: 'Activity', width: '8rem', cell: cell(log => log.activity) },
  { id: 'description', header: 'Description', cell: cell(log => <Description log={log} />) },
  { id: 'language', header: 'Language', width: '8rem', cell: cell(log => log.language) },
  { id: 'amount', header: 'Amount', align: 'end', width: '9rem', cell: cell(amountOf) },
]

/** From the `panel` width: the logs, or loading rows, as a table. */
function LogTable({ rows }: { rows: Row[] }) {
  return (
    <Table
      caption="Logs"
      captionVisibility="screen-reader"
      columns={columns}
      rows={rows}
      getRowKey={row => row.id}
      getRowProps={row => ('deleted' in row && row.deleted ? { className: 'text-muted' } : {})}
      minWidth="36rem"
      className="@max-panel:hidden"
      tableClassName="[&_td]:wrap-anywhere"
    />
  )
}

function Description({ log }: { log: UserLog }) {
  return (
    <>
      {log.description || <span className="text-muted">No description</span>}
      {log.deleted ? <> <StatusTag>Deleted</StatusTag></> : null}
    </>
  )
}

/** Below the `panel` width: each log, or loading row, as its description over its date, activity, language and amount. */
function LogList({ rows }: { rows: Row[] }) {
  return (
    <ol aria-label="Logs" className="m-0 grid list-none divide-y divide-rule border-y border-rule p-0 @panel:hidden">
      {rows.map(log => 'skeleton' in log ? (
        <li key={log.id} className="grid gap-2 py-3">{bar}{bar}</li>
      ) : (
        <li key={log.id} className={cn('grid gap-0.5 py-3 wrap-anywhere', log.deleted && 'text-muted')}>
          <span className="text-sm"><Description log={log} /></span>
          <span className="text-metadata text-muted">
            <time dateTime={log.createdAt}>{utcDay(log.createdAt)} UTC</time> · {log.activity} · {log.language} · {amountOf(log)}
          </span>
        </li>
      ))}
    </ol>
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
