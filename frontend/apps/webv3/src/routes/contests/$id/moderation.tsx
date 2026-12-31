import { createFileRoute, notFound } from '@tanstack/react-router'
import { ContestModeration } from '../../../components/ContestModeration'
import { moderationParticipants } from '../../../lib/contest-moderation'
import { contestBoardQuery } from '../../../lib/leaderboard'
import { noindex } from '../../../lib/page-meta'
import { pageUnavailable } from '../../../lib/page-status'
import { loginRedirect, viewerQueryOptions } from '../../../lib/session'
import { z } from '../../../lib/zod'

const id = z.guid().optional().catch(undefined)
const page = z.coerce.number().int().positive().optional().catch(undefined)

export const Route = createFileRoute('/contests/$id/moderation')({
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Contest moderation · Tadoku' }, noindex] }),
  validateSearch: z.object({
    q: z.coerce.string().trim().max(255).optional().catch(undefined),
    page,
    participant: id,
    logs: page,
    log: id,
    audit: page,
    event: id,
    history: page,
  }),
  beforeLoad: async ({ context: { queryClient }, params: { id }, location, cause }) => {
    if (!z.guid().safeParse(id).success) throw notFound()
    const viewer = await queryClient.ensureQueryData(viewerQueryOptions())
    if (viewer.status === 'anonymous') throw await loginRedirect(location)
    if (viewer.status === 'unavailable') pageUnavailable(queryClient, viewerQueryOptions())
    if (viewer.status !== 'signed-in') throw notFound()
    const first = moderationParticipants(id, '', 1)
    const access = await queryClient.fetchQuery({ ...first, staleTime: cause === 'preload' ? Infinity : 0 })
    if (access.kind === 'not-found') throw notFound()
    if (access.kind === 'unavailable') pageUnavailable(queryClient, first)
  },
  loader: async ({ context: { queryClient }, params: { id } }) => {
    const board = await queryClient.ensureQueryData(contestBoardQuery(id))
    if (board.kind === 'none') throw notFound()
    if (board.kind === 'unavailable') pageUnavailable(queryClient, contestBoardQuery(id))
  },
  component: ContestModeration,
})
