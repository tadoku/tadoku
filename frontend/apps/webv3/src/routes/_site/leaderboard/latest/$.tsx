import { createFileRoute } from '@tanstack/react-router'
import { LatestLeaderboard } from '../../../../components/ContestLeaderboard'
import { filterCount, parseFilters, toLogFilters, type ProfileFilters } from '../../../../lib/contest-filters'
import { latestBoardQuery, pageNumber, standingsQuery } from '../../../../lib/leaderboard'
import { boardMeta } from '../../../../lib/page-meta'
import { contestLanguagesQuery, registrationQuery } from '../../../../lib/registration'
import { viewerQueryOptions } from '../../../../lib/session'

export const Route = createFileRoute('/_site/leaderboard/latest/$')({
  validateSearch: (search: Record<string, unknown>): ProfileFilters => parseFilters(search),
  loaderDeps: ({ search }) => ({ filters: search }),
  loader: async ({ context: { queryClient }, params, deps: { filters }, cause }) => {
    const viewerRead = queryClient.ensureQueryData(viewerQueryOptions())
    const contestRead = queryClient.ensureQueryData(latestBoardQuery())
      .then(latest => (latest.kind === 'board' ? latest.board.contest.id : null))
    await Promise.all([
      filters.language.length ? queryClient.ensureQueryData(contestLanguagesQuery()) : null,
      contestRead.then(contestId => (contestId && cause !== 'stay'
        ? Promise.all([
          queryClient.ensureQueryData(standingsQuery({ kind: 'contest', contestId }, pageNumber(params._splat), toLogFilters(filters))),
          filterCount(filters) ? queryClient.ensureQueryData(standingsQuery({ kind: 'contest', contestId }, 1)) : null,
        ])
        : null)),
      Promise.all([viewerRead, contestRead]).then(([viewer, contestId]) => (viewer.status === 'signed-in' && contestId
        ? queryClient.ensureQueryData(registrationQuery(contestId))
        : null)),
    ])
    return { filtered: filterCount(filters) > 0 }
  },
  head: ({ loaderData, params }) => ({ meta: boardMeta('Latest leaderboard', pageNumber(params._splat), loaderData?.filtered) }),
  component: function LatestRoute() {
    const { _splat: page } = Route.useParams()
    return <LatestLeaderboard page={pageNumber(page)} filters={Route.useSearch()} />
  },
})
