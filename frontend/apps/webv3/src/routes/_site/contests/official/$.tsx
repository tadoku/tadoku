import { createFileRoute } from '@tanstack/react-router'
import { ContestsPage } from '../../../../components/ContestsPage'
import { loadContests } from '../../../../lib/contests'
import { pageNumber } from '../../../../lib/leaderboard'
import { pagedTitle } from '../../../../lib/page-meta'

export const Route = createFileRoute('/_site/contests/official/$')({
  head: ({ params }) => ({ meta: [{ title: pagedTitle('Official contests', pageNumber(params._splat)) }] }),
  loader: ({ context, params }) => loadContests(context.queryClient, { collection: 'official' }, pageNumber(params._splat)),
  component: function OfficialContestsRoute() {
    const { _splat: page } = Route.useParams()
    return <ContestsPage view={{ collection: 'official' }} page={pageNumber(page)} />
  },
})
