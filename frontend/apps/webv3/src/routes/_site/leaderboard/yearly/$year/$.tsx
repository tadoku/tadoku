import { createFileRoute } from '@tanstack/react-router'
import { GlobalLeaderboard } from '../../../../../components/LeaderboardPage'
import { filterCount, parseFilters, type ProfileFilters } from '../../../../../lib/contest-filters'
import { loadStandings, pageNumber, pathNumber } from '../../../../../lib/leaderboard'
import { contestLanguagesQuery } from '../../../../../lib/registration'
import { boardMeta } from '../../../../../lib/page-meta'

export const Route = createFileRoute('/_site/leaderboard/yearly/$year/$')({
  validateSearch: (search: Record<string, unknown>): ProfileFilters => parseFilters(search),
  loaderDeps: ({ search }) => ({ filters: search }),
  // A year segment without a leading integer shows the current UTC year.
  loader: async ({ context: { queryClient }, params, deps: { filters }, cause }) => {
    const currentYear = new Date().getUTCFullYear()
    const year = pathNumber(params.year, currentYear)
    await Promise.all([
      filters.language.length ? queryClient.ensureQueryData(contestLanguagesQuery()) : null,
      loadStandings(queryClient, { kind: 'year', year }, pageNumber(params._splat), filters, cause),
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
