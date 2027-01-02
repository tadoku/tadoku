import { createFileRoute, notFound } from '@tanstack/react-router'
import { ContestModeration } from '../../../components/ContestModeration'
import { checkModerationAccess } from '../../../lib/contest-moderation'
import { contestBoardQuery } from '../../../lib/leaderboard'
import { noindex } from '../../../lib/page-meta'
import { pageUnavailable } from '../../../lib/page-status'
import { loginRedirect } from '../../../lib/session'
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
    registration: page,
    logs: page,
    log: id,
    editLog: z.literal(true).optional().catch(undefined),
    audit: page,
    event: id,
    history: page,
  }).transform(search => (search.participant ? search : { ...search, registration: undefined })),
  beforeLoad: async ({ context: { queryClient }, params: { id }, location, cause }) => {
    if (!z.guid().safeParse(id).success) throw notFound()
    const access = await checkModerationAccess(queryClient, id, cause)
    if (access === 'anonymous') throw await loginRedirect(location)
    if (access !== 'found') throw notFound()
  },
  loader: async ({ context: { queryClient }, params: { id } }) => {
    const board = await queryClient.ensureQueryData(contestBoardQuery(id))
    if (board.kind === 'none') throw notFound()
    if (board.kind === 'unavailable') pageUnavailable(queryClient, contestBoardQuery(id))
  },
  component: ContestModeration,
})
