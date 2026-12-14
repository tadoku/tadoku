import { useQuery } from '@tanstack/react-query'
import { PageHeader, Tabbar } from 'paper-ui'
import type { ReactNode } from 'react'
import { filterCount, toLogFilters, type ProfileFilters } from '../lib/contest-filters'
import { firstYear, leaderboardHref, standingsQuery, type StandingsScope } from '../lib/leaderboard'
import { useLinks } from '../lib/links'
import { stringifySearch } from '../lib/search'
import { renderLink } from './router-link'
import { StandingsBoard } from './StandingsBoard'
import { YearStepper } from './YearStepper'
/** The page title and period tabs every leaderboard shares, around the board for one period. */
export function LeaderboardFrame({ period, currentYear, actions, children }: {
  period: 'latest' | 'yearly' | 'all-time'
  currentYear: number
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <div>
      <PageHeader className="mb-5" classNames={{ main: 'flex-nowrap', actions: 'max-md:my-page-actions-trim' }} title="Official leaderboard" actions={actions} />
      <Tabbar
        label="Leaderboard period"
        renderLink={renderLink}
        links={[
          { id: 'latest', label: 'Latest', href: leaderboardHref.latest(), current: period === 'latest' },
          { id: 'yearly', label: 'Yearly', href: leaderboardHref.yearly(currentYear), current: period === 'yearly' },
          { id: 'all-time', label: 'All time', href: leaderboardHref.allTime(), current: period === 'all-time' },
        ]}
      />
      {children}
    </div>
  )
}

/** The official standings for one year or all time, with the year picker for yearly boards, under the address's filters. */
export function GlobalLeaderboard({ scope, page, filters }: { scope: Exclude<StandingsScope, { kind: 'contest' }>; page: number; filters: ProfileFilters }) {
  const links = useLinks()
  const standings = useQuery(standingsQuery(scope, page, toLogFilters(filters)))
  // The route loader fetched the standings, and the fetch time travels with the dehydrated data, so server and client
  // list the same years.
  const currentYear = new Date(standings.dataUpdatedAt).getUTCFullYear()
  const yearly = scope.kind === 'year'
  const href = (next: number, applied: ProfileFilters) =>
    `${yearly ? leaderboardHref.yearly(scope.year, next) : leaderboardHref.allTime(next)}${stringifySearch(applied)}`

  return (
    <LeaderboardFrame period={yearly ? 'yearly' : 'all-time'} currentYear={currentYear}>
      <div className="mt-5 max-w-article">
        <StandingsBoard
          scope={scope}
          page={page}
          filters={filters}
          label={yearly ? `${scope.year} official standings` : 'All-time official standings'}
          heading={yearly ? (
            <div className="flex items-center gap-4">
              <span className="text-metadata text-muted">Year</span>
              <YearStepper year={scope.year} first={firstYear} current={currentYear} href={year => `${leaderboardHref.yearly(year)}${stringifySearch(filters)}`} label="Standings year" />
            </div>
          ) : <span className="text-metadata text-muted">All time</span>}
          caption={`Official contest standings ${yearly ? `in ${scope.year}` : 'of all time'}`}
          href={href}
          profileHref={(userId, applied) => (filterCount(applied)
            ? `/profile/${encodeURIComponent(userId)}/statistics/${yearly ? scope.year : 'all'}${stringifySearch(applied)}`
            : links.profile(userId))}
          count="people"
          empty={{ title: 'No official scores for this period' }}
        />
      </div>
    </LeaderboardFrame>
  )
}
