import { createFileRoute } from '@tanstack/react-router'
import { ContestsPage } from '../../../../components/ContestsPage'
import { loadContests } from '../../../../lib/contests'
import { pageNumber } from '../../../../lib/leaderboard'
import { noindex, pagedTitle } from '../../../../lib/page-meta'

export const Route = createFileRoute('/_site/contests/joined/$')({
  head: ({ params }) => ({ meta: [{ title: pagedTitle('Contests you joined', pageNumber(params._splat)) }, noindex] }),
  loader: ({ context, params }) => loadContests(context.queryClient, { collection: 'joined' }, pageNumber(params._splat)),
  component: function JoinedContestsRoute() {
    const { _splat: page } = Route.useParams()
    return <ContestsPage view={{ collection: 'joined' }} page={pageNumber(page)} />
  },
})
