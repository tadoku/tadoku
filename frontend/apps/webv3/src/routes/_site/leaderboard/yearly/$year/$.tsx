import { createFileRoute } from '@tanstack/react-router'
import { GlobalLeaderboard } from '../../../../../components/LeaderboardPage'
import { pageNumber, pathNumber, standingsQuery } from '../../../../../lib/leaderboard'

export const Route = createFileRoute('/_site/leaderboard/yearly/$year/$')({
  // A year segment without a leading integer shows the current UTC year.
  loader: async ({ context, params }) => {
    const year = pathNumber(params.year, new Date().getUTCFullYear())
    await context.queryClient.ensureQueryData(standingsQuery({ kind: 'year', year }, pageNumber(params._splat)))
    return { year }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.year ?? 'Yearly'} leaderboard · Tadoku` }] }),
  component: function YearlyRoute() {
    const { year } = Route.useLoaderData()
    const params = Route.useParams()
    return <GlobalLeaderboard scope={{ kind: 'year', year }} page={pageNumber(params._splat)} />
  },
})
