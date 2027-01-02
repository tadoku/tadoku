import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useRouterState } from '@tanstack/react-router'
import { Button, EmptyState, Flash, Pagination, SectionHeading, StatusTag, Surface, Table, listFooter, type TableColumn } from 'paper-ui'
import type { ReactNode } from 'react'
import {
  userContestFilters,
  userContestsPageSize,
  userContestsQuery,
  type OrganizedContest,
  type ParticipatingContest,
  type UserContestFilter,
} from '../lib/admin-users'
import { countLabel, numberFormat, scoreFormat } from '../lib/format'
import { useLinks } from '../lib/links'
import { stringifySearch } from '../lib/search'
import { UserTabFilters } from './AdminUserFilters'
import { LiveStatus } from './StatusViews'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/admin/users')

const filterLabels = { participating: 'Participating', organizing: 'Organizing' } as const

/**
 * The Contests tab: the contests a user joined, with their standing, or those they organize, newest start first and
 * private ones included. Narrower than the `panel` container, as beside the users list and the inspector or on a
 * phone, each contest stacks as two lines.
 */
export function AdminUserContests({ id, filter, page }: { id: string; filter: UserContestFilter; page: number }) {
  const { q, page: listPage } = route.useSearch()
  const pathname = useRouterState({ select: state => state.location.pathname })
  const contests = useQuery(userContestsQuery(id, filter, page))
  const read = contests.data?.ok ? contests.data.data : undefined
  const pageHref = (target: number) => `${pathname}${stringifySearch({
    ...(q ? { q } : {}),
    ...(listPage ? { page: listPage } : {}),
    ...(filter === 'participating' ? {} : { filter }),
    ...(target > 1 ? { tabPage: target } : {}),
  })}`

  const failed = contests.isError || contests.data?.ok === false
  const loading = !failed && !read

  return (
    <Surface as="section" aria-labelledby="admin-user-contests" className="@container grid gap-4 p-record-inset">
      <SectionHeading level={2} id="admin-user-contests" title="Contests" />
      <LiveStatus message={loading ? 'Loading contests' : undefined} />
      <UserTabFilters
        label="Contest filters"
        current={filter}
        filters={userContestFilters.map(id => ({ id, label: filterLabels[id], count: read?.counts[id] }))}
      />
      {failed ? (
        <Flash
          variant="danger"
          action={<Button variant="outline" loading={contests.isFetching} onClick={() => void contests.refetch()}>Try again</Button>}
        >
          Couldn’t load this user’s contests.
        </Flash>
      ) : !read ? (
        <div aria-busy="true">
          {contestRows({ filter, contests: skeletonRows })}
        </div>
      ) : read.contests.length > 0 ? (
        <>
          {contestRows(read)}
          <ContestPager page={read.page} shown={read.contests.length} total={read.counts[read.filter]} pageHref={pageHref} />
        </>
      ) : read.page > 1 ? (
        <EmptyState
          headingLevel={3}
          title="This page is past the end of the contests"
          description={`This user ${read.filter === 'participating' ? 'has joined' : 'organizes'} ${countLabel(read.counts[read.filter], 'contest')}.`}
          actions={<AppLink href={pageHref(1)} className="text-link hover:text-link-hover">Back to first page</AppLink>}
        />
      ) : read.filter === 'participating' ? (
        <EmptyState headingLevel={3} title="Hasn’t joined a contest." />
      ) : (
        <EmptyState
          headingLevel={3}
          title="Doesn’t organize any contests."
        />
      )}
    </Surface>
  )
}

type Skeleton = { id: string; skeleton: true }

const skeletonRows: Skeleton[] = [1, 2, 3].map(index => ({ id: `skeleton-${index}`, skeleton: true }))

const isSkeleton = (row: object): row is Skeleton => 'skeleton' in row

/** A placeholder bar in a loading row's cell. */
const bar = <span aria-hidden="true" className="inline-block h-3 w-16 rounded-pill bg-rule align-middle" />

const cell = <T extends object>(render: (contest: T) => ReactNode) => (row: T | Skeleton) => isSkeleton(row) ? bar : render(row)

const visibilityLabels = { official: 'Official', private: 'Private', public: 'Public' } as const

/** The title, linking to the public contest page, tagged Private when `tagged`. */
function ContestTitle({ contest, tagged }: { contest: ParticipatingContest | OrganizedContest; tagged: boolean }) {
  return (
    <>
      <AppLink href={useLinks().contest(contest.id)} className="text-link hover:text-link-hover">{contest.title}</AppLink>
      {tagged && contest.visibility === 'private' ? <> <StatusTag>Private</StatusTag></> : null}
    </>
  )
}

const score = ({ standing }: ParticipatingContest) => (standing ? scoreFormat.format(standing.score) : '—')
const rank = ({ standing }: ParticipatingContest) => (standing ? `${standing.tie ? '=' : ''}${standing.rank}` : '—')
const dates = (contest: OrganizedContest) => `${contest.start} – ${contest.end}`

interface View<T> {
  columns: TableColumn<T | Skeleton>[]
  minWidth: string
  tagged: boolean
  /** The stacked row's second line. */
  line: (contest: T) => ReactNode
}

const participating: View<ParticipatingContest> = {
  columns: [
    { id: 'contest', header: 'Contest', cellClassName: 'wrap-anywhere', cell: cell(contest => <ContestTitle contest={contest} tagged />) },
    { id: 'languages', header: 'Languages', width: '10rem', cell: cell(contest => contest.languages.join(', ')) },
    { id: 'score', header: 'Score', align: 'end', width: '7rem', cell: cell(score) },
    { id: 'rank', header: 'Rank', align: 'end', width: '6rem', cell: cell(rank) },
  ],
  minWidth: '34rem',
  tagged: true,
  line: contest => `${contest.languages.join(', ')} · Score ${score(contest)} · Rank ${rank(contest)}`,
}

const organizing: View<OrganizedContest> = {
  columns: [
    { id: 'contest', header: 'Contest', cellClassName: 'wrap-anywhere', cell: cell(contest => <ContestTitle contest={contest} tagged={false} />) },
    { id: 'visibility', header: 'Visibility', width: '7rem', cell: cell(contest => visibilityLabels[contest.visibility]) },
    { id: 'registered', header: 'Registered', align: 'end', width: '7rem', cell: cell(contest => numberFormat.format(contest.registered)) },
    { id: 'dates', header: 'Dates (UTC)', width: '14rem', cell: cell(dates) },
  ],
  minWidth: '38rem',
  tagged: false,
  line: contest => (
    <>
      {visibilityLabels[contest.visibility]} · {countLabel(contest.registered, 'registration')} ·{' '}
      <span className="whitespace-nowrap">{dates(contest)} UTC</span>
    </>
  ),
}

type Shown =
  | { filter: 'participating'; contests: (ParticipatingContest | Skeleton)[] }
  | { filter: 'organizing'; contests: (OrganizedContest | Skeleton)[] }

/** A page's contests, or loading rows, under its filter's columns. */
const contestRows = (shown: Shown) => (shown.filter === 'participating'
  ? <ContestRows view={participating} rows={shown.contests} />
  : <ContestRows view={organizing} rows={shown.contests} />)

/** From the `panel` width a table; below it, each contest as its title over the rest. */
function ContestRows<T extends ParticipatingContest | OrganizedContest>({ view, rows }: { view: View<T>; rows: (T | Skeleton)[] }) {
  return (
    <>
      <Table
        caption="Contests"
        captionVisibility="screen-reader"
        columns={view.columns}
        rows={rows}
        getRowKey={row => row.id}
        minWidth={view.minWidth}
        className="@max-panel:hidden"
      />
      <ol aria-label="Contests" className="m-0 grid list-none divide-y divide-rule border-y border-rule p-0 @panel:hidden">
        {rows.map(row => isSkeleton(row) ? (
          <li key={row.id} className="grid gap-2 py-3">{bar}{bar}</li>
        ) : (
          <li key={row.id} className="grid gap-0.5 py-3 wrap-anywhere">
            <span className="text-sm"><ContestTitle contest={row} tagged={view.tagged} /></span>
            <span className="text-metadata text-muted">{view.line(row)}</span>
          </li>
        ))}
      </ol>
    </>
  )
}

function ContestPager({ page, shown, total, pageHref }: { page: number; shown: number; total: number; pageHref: (page: number) => string }) {
  const first = (page - 1) * userContestsPageSize + 1
  const pages = Math.ceil(total / userContestsPageSize)
  const footer = listFooter()
  return (
    <div className={footer.root()}>
      <p className={footer.summary()}>{numberFormat.format(first)}–{numberFormat.format(first + shown - 1)} of {countLabel(total, 'contest')}</p>
      {pages > 1 ? <Pagination label="Contest pages" totalPages={pages} currentPage={page} getHref={pageHref} renderLink={renderLink} compact /> : null}
    </div>
  )
}
