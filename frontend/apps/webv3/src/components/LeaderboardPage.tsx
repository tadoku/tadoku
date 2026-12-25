import { useRouterState } from '@tanstack/react-router'
import { PageHeader } from 'paper-ui'
import type { ReactNode } from 'react'
import { filterCount, type ProfileFilters } from '../lib/contest-filters'
import { firstYear, leaderboardHref, type StandingsScope } from '../lib/leaderboard'
import { useLinks } from '../lib/links'
import { stringifySearch } from '../lib/search'
import { PageTabs } from './PageTabs'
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
      <PageTabs
        label="Leaderboard period"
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

/**
 * The official standings for one year or all time, with the year picker for yearly boards, under the address's filters.
 * `currentYear` is the route loader's UTC year, which travels with the dehydrated loader data, so server and client list
 * the same years while a new board loads.
 */
export function GlobalLeaderboard({ scope, page, filters, currentYear }: {
  scope: Exclude<StandingsScope, { kind: 'contest' }>
  page: number
  filters: ProfileFilters
  currentYear: number
}) {
  const links = useLinks()
  const yearly = scope.kind === 'year'
  // The year on screen stays while another loads: steps, filters and page numbers build on the year asked for.
  const path = useRouterState({ select: state => state.location.pathname })
  const requested = /^\/leaderboard\/yearly\/(\d{4})(\/|$)/.exec(path)?.[1]
  const year = yearly ? Number(requested ?? scope.year) : currentYear
  const href = (next: number, applied: ProfileFilters) =>
    `${yearly ? leaderboardHref.yearly(year, next) : leaderboardHref.allTime(next)}${stringifySearch(applied)}`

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
              <YearStepper year={year} first={firstYear} current={currentYear} href={target => `${leaderboardHref.yearly(target)}${stringifySearch(filters)}`} label="Standings year" />
            </div>
          ) : null}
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
