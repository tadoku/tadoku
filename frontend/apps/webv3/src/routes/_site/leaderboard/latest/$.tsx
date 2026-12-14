import { createFileRoute, redirect } from '@tanstack/react-router'
import { LatestLeaderboard } from '../../../../components/ContestLeaderboard'
import { filterCount, parseFilters, toLogFilters, type ProfileFilters } from '../../../../lib/contest-filters'
import { contestPhase, latestBoardQuery, pageNumber, readDay, standingsQuery } from '../../../../lib/leaderboard'
import { boardMeta } from '../../../../lib/page-meta'
import { contestLanguagesQuery, registrationQuery } from '../../../../lib/registration'
import { viewerQueryOptions } from '../../../../lib/session'

export const Route = createFileRoute('/_site/leaderboard/latest/$')({
  validateSearch: (search: Record<string, unknown>): ProfileFilters => parseFilters(search),
  loaderDeps: ({ search }) => ({ filters: search }),
  loader: async ({ context: { queryClient }, params, deps: { filters }, cause }) => {
    const viewerRead = queryClient.ensureQueryData(viewerQueryOptions())
    const contestRead = queryClient.ensureQueryData(latestBoardQuery()).then(latest => {
      if (latest.kind !== 'board') return null
      // The API refuses tag filters on an ended contest, so its address drops them.
      if (filters.tag.length && contestPhase(latest.board.contest, readDay(Date.now())).ended) {
        throw redirect({ to: '/leaderboard/latest/$', params, search: { ...filters, tag: [] }, replace: true })
      }
      return latest.board.contest.id
    })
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
  head: ({ loaderData }) => ({ meta: boardMeta('Latest leaderboard', loaderData?.filtered) }),
  component: function LatestRoute() {
    const { _splat: page } = Route.useParams()
    return <LatestLeaderboard page={pageNumber(page)} filters={Route.useSearch()} />
  },
})
