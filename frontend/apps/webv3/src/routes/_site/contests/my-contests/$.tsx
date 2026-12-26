import { createFileRoute } from '@tanstack/react-router'
import { ContestsPage } from '../../../../components/ContestsPage'
import { loadContests } from '../../../../lib/contests'
import { pageNumber } from '../../../../lib/leaderboard'
import { noindex, pagedTitle } from '../../../../lib/page-meta'

export const Route = createFileRoute('/_site/contests/my-contests/$')({
  head: ({ params }) => ({ meta: [{ title: pagedTitle('Contests you organize', pageNumber(params._splat)) }, noindex] }),
  loader: ({ context, params }) => loadContests(context.queryClient, { collection: 'organizing' }, pageNumber(params._splat)),
  component: function MyContestsRoute() {
    const { _splat: page } = Route.useParams()
    return <ContestsPage view={{ collection: 'organizing' }} page={pageNumber(page)} />
  },
})
