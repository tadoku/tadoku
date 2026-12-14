import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Button, EmptyState, Pagination, Table, cn, listFooter, type TableColumn } from 'paper-ui'
import type { ImmersionLeaderboard, ImmersionLeaderboardEntry } from 'api-client'
import type { ReactNode } from 'react'
import { countLabel, numberFormat, scoreFormat } from '../lib/format'
import { standingsPageSize } from '../lib/leaderboard'
import type { Read } from '../lib/result'
import { viewerQueryOptions } from '../lib/session'
import { AppLink, renderLink } from './router-link'
import { Person, Rank } from '../patterns/StandingsParts'

interface StandingsProps {
  /** One page of standings; undefined while it loads after a client navigation. */
  result: Read<ImmersionLeaderboard> | undefined
  page: number
  /** Names the scope for assistive technology, for example `Official contests in 2026`. */
  caption: string
  /** Ranked by filtered scores: the headings and caption say so, ranks are outlined and rows scroll clear of the pinned notice. */
  filtered?: boolean
  pageHref: (page: number) => string
  profileHref: (userId: string) => string
  empty: { title: string; description?: string; actions?: ReactNode }
  retrying: boolean
  onRetry: () => void
}

/** A page of ranked participants with ties, the viewer's own row, pagination and its empty and failed states. */
export function Standings({ result, page, caption, filtered = false, pageHref, profileHref, empty, retrying, onRetry }: StandingsProps) {
  const { data: viewer } = useQuery(viewerQueryOptions())
  const viewerId = viewer?.status === 'signed-in' ? viewer.userId : undefined

  if (result && !result.ok) {
    return (
      <div className="border-t border-rule px-5 max-md:px-4">
        <EmptyState
          variant="plain"
          headingLevel={3}
          title="Standings could not be loaded"
          actions={<Button variant="outline" loading={retrying} onClick={onRetry}>Try again</Button>}
        />
      </div>
    )
  }
  if (!result) return <p className="m-0 border-t border-rule px-5 py-6 max-md:px-4" role="status">Loading standings…</p>

  const { entries, total_size: total } = result.data
  if (entries.length === 0) {
    return total > 0 ? (
      <div className="border-t border-rule px-5 max-md:px-4">
        <EmptyState
          variant="plain"
          headingLevel={3}
          title="This page is past the end of the standings"
          description={`The standings have ${countLabel(total, 'participant')}.`}
          actions={<Link className="text-link hover:text-link-hover" to={pageHref(1)}>Go to the first page</Link>}
        />
      </div>
    ) : <div className="border-t border-rule px-5 max-md:px-4"><EmptyState variant="plain" headingLevel={3} {...empty} /></div>
  }

  const columns: TableColumn<ImmersionLeaderboardEntry>[] = [
    {
      id: 'rank',
      header: filtered ? 'Rank in filter' : 'Rank',
      width: filtered ? '6rem' : '4.5rem',
      cell: row => (
        <Rank rank={row.rank} filtered={filtered}>{row.is_tie ? <abbr title="Tied rank">T</abbr> : null}{row.rank}</Rank>
      ),
    },
    {
      id: 'participant',
      header: 'Participant',
      rowHeader: true,
      cell: row => (
        <Person you={row.user_id === viewerId}>
          <AppLink className="text-ink no-underline wrap-break-word hover:text-link hover:underline max-lg:underline max-lg:decoration-rule max-lg:underline-offset-link" href={profileHref(row.user_id)}>{row.user_display_name}</AppLink>
        </Person>
      ),
    },
    { id: 'score', header: filtered ? 'Filtered score' : 'Score', align: 'end', width: '7rem', cell: row => scoreFormat.format(row.score) },
  ]
  const first = (page - 1) * standingsPageSize + 1
  const totalPages = Math.max(page, Math.ceil(total / standingsPageSize))

  return (
    <>
      <Table
        caption={filtered ? `${caption}, by rank in filter and filtered score` : caption}
        captionVisibility="screen-reader"
        columns={columns}
        rows={entries}
        getRowKey={row => row.user_id}
        getRowProps={row => (row.user_id === viewerId ? { 'aria-current': 'true', className: 'bg-action-soft hover:bg-current-row-hover' } : {})}
        minWidth="17rem"
        linkedRows
        tableClassName={cn(
          'tabular-nums border-y-0 [&_tbody_tr:last-child>*]:border-b-0 [&_td]:px-5 [&_th]:px-5 max-md:[&_td]:px-4 max-md:[&_th]:px-4',
          filtered && 'max-md:[&_tbody_tr]:scroll-mt-24',
        )}
      />
      {totalPages > 1 ? (
        <div className={listFooter().root({className: 'border-t border-rule px-5 py-3 max-md:px-4'})}>
          <p className={listFooter().summary()}>
            {numberFormat.format(first)}–{numberFormat.format(first + entries.length - 1)} of {countLabel(total, 'participant')}
          </p>
          <Pagination totalPages={totalPages} currentPage={page} getHref={pageHref} renderLink={renderLink} label="Standings pages" classNames={{ list: 'max-md:flex-wrap' }} />
        </div>
      ) : null}
    </>
  )
}
