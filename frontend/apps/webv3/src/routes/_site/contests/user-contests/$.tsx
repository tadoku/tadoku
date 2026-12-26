import { createFileRoute } from '@tanstack/react-router'
import { ContestsPage } from '../../../../components/ContestsPage'
import { loadContests } from '../../../../lib/contests'
import { pageNumber } from '../../../../lib/leaderboard'
import { pagedTitle } from '../../../../lib/page-meta'

export const Route = createFileRoute('/_site/contests/user-contests/$')({
  head: ({ params }) => ({ meta: [{ title: pagedTitle('Community contests', pageNumber(params._splat)) }] }),
  loader: ({ context, params }) => loadContests(context.queryClient, { collection: 'community' }, pageNumber(params._splat)),
  component: function CommunityContestsRoute() {
    const { _splat: page } = Route.useParams()
    return <ContestsPage view={{ collection: 'community' }} page={pageNumber(page)} />
  },
})
