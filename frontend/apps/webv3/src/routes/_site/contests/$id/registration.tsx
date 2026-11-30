import { createFileRoute, notFound } from '@tanstack/react-router'
import { z } from '../../../../lib/zod'
import { ContestRegistrationPage } from '../../../../components/ContestRegistration'
import { ContestNotFound } from '../../../../components/ContestPage'
import { contestBoardQuery } from '../../../../lib/leaderboard'
import { contestLanguagesQuery, registrationQuery } from '../../../../lib/registration'
import { loginRedirect, viewerQueryOptions } from '../../../../lib/session'
import { pageUnavailable } from '../../../../lib/page-status'
import { noindex } from '../../../../lib/page-meta'

export const Route = createFileRoute('/_site/contests/$id/registration')({
  loader: async ({ context: { queryClient }, params, location }) => {
    if (!z.guid().safeParse(params.id).success) throw notFound()
    const [viewer, board] = await Promise.all([
      queryClient.ensureQueryData(viewerQueryOptions()),
      queryClient.ensureQueryData(contestBoardQuery(params.id)),
    ])
    // As in Webv2, registration needs an account: anonymous visitors log in and return here.
    if (viewer.status === 'anonymous') {
      throw await loginRedirect(location)
    }
    if (board.kind === 'none') throw notFound()
    if (board.kind === 'unavailable') pageUnavailable(queryClient, contestBoardQuery(params.id))
    if (viewer.status !== 'signed-in') return { title: undefined }

    const { contest } = board.board
    await Promise.all([
      queryClient.ensureQueryData(registrationQuery(contest.id)),
      contest.allowed_languages?.length ? null : queryClient.ensureQueryData(contestLanguagesQuery()),
    ])
    return { title: contest.title }
  },
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ? `Join ${loaderData.title} · Tadoku` : 'Contest registration · Tadoku' }, noindex],
  }),
  notFoundComponent: ContestNotFound,
  component: function RegistrationRoute() {
    const { id } = Route.useParams()
    return <ContestRegistrationPage contestId={id} />
  },
})
