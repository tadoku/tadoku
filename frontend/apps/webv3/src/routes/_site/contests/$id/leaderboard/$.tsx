import { createFileRoute, notFound } from '@tanstack/react-router'
import { z } from '../../../../../lib/zod'
import { ContestNotFound, ContestPage } from '../../../../../components/ContestPage'
import { contestBoardQuery, pageNumber, standingsQuery } from '../../../../../lib/leaderboard'
import { registrationQuery } from '../../../../../lib/registration'
import { viewerQueryOptions } from '../../../../../lib/session'
import { pageUnavailable } from '../../../../../lib/page-status'
import { contestDescription, noindex, sharingMeta } from '../../../../../lib/page-meta'

export const Route = createFileRoute('/_site/contests/$id/leaderboard/$')({
  loader: async ({ context: { queryClient }, params }) => {
    if (!z.guid().safeParse(params.id).success) throw notFound()
    const viewerRead = queryClient.ensureQueryData(viewerQueryOptions())
    const [board] = await Promise.all([
      queryClient.ensureQueryData(contestBoardQuery(params.id)),
      queryClient.ensureQueryData(standingsQuery({ kind: 'contest', contestId: params.id }, pageNumber(params._splat))),
      viewerRead.then(viewer => (viewer.status === 'signed-in'
        ? queryClient.ensureQueryData(registrationQuery(params.id))
        : null)),
    ])
    if (board.kind === 'none') throw notFound()
    if (board.kind === 'unavailable') pageUnavailable(queryClient, contestBoardQuery(params.id))
    const { contest } = board.board
    return { title: contest.title, description: contestDescription(contest), private: contest.private }
  },
  // A private contest is open to anyone with its URL, but stays out of search results.
  head: ({ loaderData }) => ({
    meta: loaderData
      ? [...sharingMeta(loaderData.title, loaderData.description), ...(loaderData.private ? [noindex] : [])]
      : [{ title: 'Contest · Tadoku' }],
  }),
  notFoundComponent: ContestNotFound,
  component: function ContestRoute() {
    const { id, _splat: page } = Route.useParams()
    return <ContestPage contestId={id} view="standings" page={pageNumber(page)} />
  },
})
