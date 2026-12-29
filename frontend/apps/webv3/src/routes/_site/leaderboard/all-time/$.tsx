import { createFileRoute } from '@tanstack/react-router'
import { GlobalLeaderboard } from '../../../../components/LeaderboardPage'
import { filterCount, parseFilters, type ProfileFilters } from '../../../../lib/contest-filters'
import { loadStandings, pageNumber } from '../../../../lib/leaderboard'
import { contestLanguagesQuery } from '../../../../lib/registration'
import { boardMeta } from '../../../../lib/page-meta'

export const Route = createFileRoute('/_site/leaderboard/all-time/$')({
  validateSearch: (search: Record<string, unknown>): ProfileFilters => parseFilters(search),
  loaderDeps: ({ search }) => ({ filters: search }),
  loader: async ({ context: { queryClient }, params, deps: { filters }, cause }) => {
    await Promise.all([
      filters.language.length ? queryClient.ensureQueryData(contestLanguagesQuery()) : null,
      loadStandings(queryClient, { kind: 'all-time' }, pageNumber(params._splat), filters, cause),
    ])
    return { currentYear: new Date().getUTCFullYear(), filtered: filterCount(filters) > 0 }
  },
  head: ({ loaderData, params }) => ({ meta: boardMeta('All time leaderboard', pageNumber(params._splat), loaderData?.filtered) }),
  component: function AllTimeRoute() {
    const { _splat: page } = Route.useParams()
    return <GlobalLeaderboard scope={{ kind: 'all-time' }} page={pageNumber(page)} filters={Route.useSearch()} currentYear={Route.useLoaderData().currentYear} />
  },
})
