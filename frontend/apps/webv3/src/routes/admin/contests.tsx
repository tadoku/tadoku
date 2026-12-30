import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminContests } from '../../components/AdminContests'
import { moderationContests } from '../../lib/admin-moderation'
import { pageUnavailable } from '../../lib/page-status'
import { z } from '../../lib/zod'

const id = z.guid().optional().catch(undefined)
const page = z.coerce.number().int().positive().optional().catch(undefined)

export const Route = createFileRoute('/admin/contests')({
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Moderation · Admin · Tadoku' }] }),
  validateSearch: z.object({
    type: z.literal('community').optional().catch(undefined),
    contests: page,
    contest: id,
    q: z.coerce.string().trim().max(255).optional().catch(undefined),
    page,
    participant: id,
    logs: page,
    log: id,
    audit: page,
    event: id,
    history: page,
  }),
  loader: async ({ context: { queryClient }, cause }) => {
    const access = await queryClient.fetchQuery({ ...moderationContests(), staleTime: cause === 'enter' ? 0 : Infinity })
    if (access.kind === 'not-found') throw notFound()
    if (access.kind === 'unavailable') pageUnavailable(queryClient, moderationContests())
  },
  component: AdminContests,
})
