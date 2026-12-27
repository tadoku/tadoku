import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import type { ImmersionLeaderboard } from 'api-client'
import { PageHeader, SectionHeading, StatGrid, Surface, listRows } from 'paper-ui'
import { userCountQuery } from '../lib/admin-users'
import { formatPeriod, numberFormat, scoreFormat } from '../lib/format'
import { homeBoardQuery } from '../lib/home'
import { latestBoardQuery, standingsQuery } from '../lib/leaderboard'

const route = getRouteApi('/admin/')
const rows = listRows()

/** The admin home: the latest official round, this year's leaders and how many accounts Tadoku has. */
export function AdminDashboard() {
  const { year } = route.useLoaderData()
  const users = useQuery(userCountQuery()).data
  const latest = useQuery(latestBoardQuery()).data
  const contest = latest?.kind === 'board' ? latest.board.contest : null
  const board = useQuery({ ...homeBoardQuery(contest?.id ?? ''), enabled: contest !== null })
  const yearly = useQuery(standingsQuery({ kind: 'year', year }, 1)).data
  const { summary, standings } = board.data ?? {}

  return (
    <div className="grid gap-6">
      <PageHeader title="Dashboard" className="mb-0" />
      <StatGrid
        variant="sheet"
        stats={[
          { label: 'Accounts', value: users?.ok ? numberFormat.format(users.data) : 'Unavailable' },
          { label: 'Round participants', value: standings ? numberFormat.format(standings.total_size) : '–' },
          { label: 'Round languages', value: summary ? numberFormat.format(summary.language_count) : '–' },
          { label: 'Round score', value: summary ? scoreFormat.format(summary.total_score) : '–' },
        ]}
      />
      <div className="grid grid-cols-halves items-start gap-6 max-lg:grid-cols-single">
        <Surface as="section" className="grid content-start gap-4 p-record-inset" aria-labelledby="admin-round">
          <SectionHeading
            level={2}
            id="admin-round"
            title={contest?.title ?? 'Latest official round'}
            description={contest ? formatPeriod(contest) : undefined}
          />
          {latest?.kind === 'none' ? <p className="m-0 text-muted">No official round yet.</p>
            : latest?.kind === 'unavailable' || board.isError ? <p className="m-0 text-muted">The round couldn’t be loaded.</p>
            : <TopFive standings={standings ?? null} />}
        </Surface>
        <Surface as="section" className="grid content-start gap-4 p-record-inset" aria-labelledby="admin-yearly">
          <SectionHeading level={2} id="admin-yearly" title={`${year} leaderboard`} />
          {yearly && !yearly.ok ? <p className="m-0 text-muted">The leaderboard couldn’t be loaded.</p>
            : <TopFive standings={yearly?.ok ? yearly.data : null} />}
        </Surface>
      </div>
    </div>
  )
}

function TopFive({ standings }: { standings: ImmersionLeaderboard | null }) {
  const entries = standings?.entries.slice(0, 5) ?? []
  if (standings && entries.length === 0) return <p className="m-0 text-muted">No scores yet.</p>
  return (
    <ol className={rows.root()}>
      {entries.map(entry => (
        <li key={entry.user_id} className={rows.item({ class: 'flex gap-inline' })}>
          <span className="text-muted tabular-nums">{entry.is_tie ? <abbr title="Tied rank">T</abbr> : null}{entry.rank}.</span>
          <span className="flex-1">{entry.user_display_name}</span>
          <span className="tabular-nums">{scoreFormat.format(entry.score)}</span>
        </li>
      ))}
    </ol>
  )
}
