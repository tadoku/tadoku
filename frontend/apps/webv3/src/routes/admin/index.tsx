import { createFileRoute } from '@tanstack/react-router'
import { AdminDashboard } from '../../components/AdminDashboard'
import { userCountQuery } from '../../lib/admin-users'
import { homeBoardQuery } from '../../lib/home'
import { latestBoardQuery, standingsQuery } from '../../lib/leaderboard'

export const Route = createFileRoute('/admin/')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Dashboard · Admin · Tadoku' }] }),
  // Each card has its own failure state, so the page renders whatever loaded.
  loader: async ({ context: { queryClient } }) => {
    const year = new Date().getUTCFullYear()
    const [latest] = await Promise.all([
      queryClient.ensureQueryData(latestBoardQuery()),
      queryClient.ensureQueryData(userCountQuery()),
      queryClient.ensureQueryData(standingsQuery({ kind: 'year', year }, 1)),
    ])
    // A failed board read stays in its query, which the round card shows as an error.
    if (latest.kind === 'board') await queryClient.prefetchQuery(homeBoardQuery(latest.board.contest.id))
    return { year }
  },
  component: AdminDashboard,
})
