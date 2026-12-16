import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { z } from '../../../../../lib/zod'
import { ContestNotFound, ContestPage } from '../../../../../components/ContestPage'
import { filterCount, parseFilters, toLogFilters, type ProfileFilters } from '../../../../../lib/contest-filters'
import { contestBoardQuery, contestPhase, pageNumber, readDay, standingsQuery } from '../../../../../lib/leaderboard'
import { contestLanguagesQuery, registrationQuery } from '../../../../../lib/registration'
import { viewerQueryOptions } from '../../../../../lib/session'
import { pageUnavailable } from '../../../../../lib/page-status'
import { contestDescription, noindex, sharingMeta } from '../../../../../lib/page-meta'

export const Route = createFileRoute('/_site/contests/$id/leaderboard/$')({
  // Unknown or malformed filter values are dropped here, so the address and the API only ever see valid ones.
  validateSearch: (search: Record<string, unknown>): ProfileFilters => parseFilters(search),
  loaderDeps: ({ search }) => ({ filters: search }),
  loader: async ({ context: { queryClient }, params, deps, cause }) => {
    if (!z.guid().safeParse(params.id).success) throw notFound()
    const { filters } = deps
    const scope = { kind: 'contest', contestId: params.id } as const
    const viewerRead = queryClient.ensureQueryData(viewerQueryOptions())
    const boardRead = queryClient.ensureQueryData(contestBoardQuery(params.id))
    // The API refuses tag filters on an ended contest, so a tagged board waits for the contest's dates and an ended
    // contest's address drops its tags. A filter change keeps showing the current standings while the new ones load.
    const standingsRead = (filters.tag.length ? boardRead : Promise.resolve(null)).then(board => {
      if (board?.kind === 'board' && contestPhase(board.board.contest, readDay(Date.now())).ended) {
        throw redirect({ to: '/contests/$id/leaderboard/$', params, search: { ...filters, tag: [] }, replace: true })
      }
      return cause === 'stay' ? null : Promise.all([
        queryClient.ensureQueryData(standingsQuery(scope, pageNumber(params._splat), toLogFilters(filters))),
        filterCount(filters) ? queryClient.ensureQueryData(standingsQuery(scope, 1)) : null,
      ])
    })
    const [board] = await Promise.all([
      boardRead,
      standingsRead,
      filters.language.length ? queryClient.ensureQueryData(contestLanguagesQuery()) : null,
      viewerRead.then(viewer => (viewer.status === 'signed-in'
        ? queryClient.ensureQueryData(registrationQuery(params.id))
        : null)),
    ])
    if (board.kind === 'none') throw notFound()
    if (board.kind === 'unavailable') pageUnavailable(queryClient, contestBoardQuery(params.id))
    const { contest } = board.board
    return { title: contest.title, description: contestDescription(contest), private: contest.private, filtered: filterCount(filters) > 0 }
  },
  // A private contest is open to anyone with its URL, but stays out of search results, as do filtered boards.
  head: ({ loaderData }) => ({
    meta: loaderData
      ? [
        ...sharingMeta(loaderData.filtered ? `${loaderData.title} (filtered)` : loaderData.title, loaderData.description),
        ...(loaderData.private || loaderData.filtered ? [noindex] : []),
      ]
      : [{ title: 'Contest · Tadoku' }],
  }),
  notFoundComponent: ContestNotFound,
  component: function ContestRoute() {
    const { id, _splat: page } = Route.useParams()
    const filters = Route.useSearch()
    return <ContestPage contestId={id} view="standings" page={pageNumber(page)} filters={filters} />
  },
})
