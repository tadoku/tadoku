import { createFileRoute } from '@tanstack/react-router'
import { GlobalLeaderboard } from '../../../../../components/LeaderboardPage'
import { filterCount, parseFilters, toLogFilters, type ProfileFilters } from '../../../../../lib/contest-filters'
import { boardOnScreen, pageNumber, pathNumber, standingsQuery } from '../../../../../lib/leaderboard'
import { contestLanguagesQuery } from '../../../../../lib/registration'
import { boardMeta } from '../../../../../lib/page-meta'

export const Route = createFileRoute('/_site/leaderboard/yearly/$year/$')({
  validateSearch: (search: Record<string, unknown>): ProfileFilters => parseFilters(search),
  loaderDeps: ({ search }) => ({ filters: search }),
  // A year segment without a leading integer shows the current UTC year.
  loader: async ({ context: { queryClient }, params, deps: { filters }, cause }) => {
    const currentYear = new Date().getUTCFullYear()
    const year = pathNumber(params.year, currentYear)
    const scope = { kind: 'year', year } as const
    // Another page or filter of the year on screen loads inside its board; another year's board replaces it once read.
    const shown = cause === 'stay' && boardOnScreen(queryClient, scope)
    await Promise.all([
      filters.language.length ? queryClient.ensureQueryData(contestLanguagesQuery()) : null,
      shown ? null : queryClient.ensureQueryData(standingsQuery(scope, pageNumber(params._splat), toLogFilters(filters))),
    ])
    return { year, currentYear, filtered: filterCount(filters) > 0 }
  },
  head: ({ loaderData, params }) => ({ meta: boardMeta(`${loaderData?.year ?? 'Yearly'} leaderboard`, pageNumber(params._splat), loaderData?.filtered) }),
  component: function YearlyRoute() {
    const { year, currentYear } = Route.useLoaderData()
    const params = Route.useParams()
    return <GlobalLeaderboard scope={{ kind: 'year', year }} page={pageNumber(params._splat)} filters={Route.useSearch()} currentYear={currentYear} />
  },
})
