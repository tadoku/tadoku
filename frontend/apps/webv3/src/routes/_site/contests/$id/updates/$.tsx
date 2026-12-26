import { createFileRoute, notFound } from '@tanstack/react-router'
import { z } from '../../../../../lib/zod'
import { ContestNotFound, ContestPage } from '../../../../../components/ContestPage'
import { contestLogsQuery } from '../../../../../lib/contest-activity'
import { contestBoardQuery, pageNumber } from '../../../../../lib/leaderboard'
import { registrationQuery } from '../../../../../lib/registration'
import { viewerQueryOptions } from '../../../../../lib/session'
import { pageUnavailable } from '../../../../../lib/page-status'
import { contestDescription, noindex, pagedTitle, sharingMeta } from '../../../../../lib/page-meta'

export const Route = createFileRoute('/_site/contests/$id/updates/$')({
  loader: async ({ context: { queryClient }, params }) => {
    if (!z.guid().safeParse(params.id).success) throw notFound()
    const viewerRead = queryClient.ensureQueryData(viewerQueryOptions())
    const [board] = await Promise.all([
      queryClient.ensureQueryData(contestBoardQuery(params.id)),
      queryClient.ensureQueryData(contestLogsQuery({ contestId: params.id, page: pageNumber(params._splat) })),
      viewerRead.then(viewer => (viewer.status === 'signed-in'
        ? queryClient.ensureQueryData(registrationQuery(params.id))
        : null)),
    ])
    if (board.kind === 'none') throw notFound()
    if (board.kind === 'unavailable') pageUnavailable(queryClient, contestBoardQuery(params.id))
    const { contest } = board.board
    return { title: contest.title, description: contestDescription(contest), private: contest.private }
  },
  head: ({ loaderData, params }) => {
    if (!loaderData) return { meta: [{ title: 'Contest activity · Tadoku' }] }
    const name = `Activity · ${loaderData.title}`
    const title = pagedTitle(name, pageNumber(params._splat))
    return { meta: [...sharingMeta(name, loaderData.description, title), ...(loaderData.private ? [noindex] : [])] }
  },
  notFoundComponent: ContestNotFound,
  component: function ContestUpdatesRoute() {
    const { id, _splat: page } = Route.useParams()
    return <ContestPage contestId={id} view="updates" page={pageNumber(page)} />
  },
})
