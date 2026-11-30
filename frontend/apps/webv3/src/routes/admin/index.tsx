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
    // oxlint-disable-next-line tadoku/no-swallowed-rejection -- The round card renders the board query's error.
    if (latest.kind === 'board') await queryClient.ensureQueryData(homeBoardQuery(latest.board.contest.id)).catch(() => null)
    return { year }
  },
  component: AdminDashboard,
})
