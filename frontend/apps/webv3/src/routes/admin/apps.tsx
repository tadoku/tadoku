import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminApps } from '../../components/AdminApps'
import { appsQuery } from '../../lib/admin-apps'
import { utcToday } from '../../lib/format'
import { z } from '../../lib/zod'

/**
 * The OAuth app list, kept beside an open app; its filter and search stay in the address of every app page. It
 * doesn't exist while the oauth-apps flag is off for the administrator.
 */
export const Route = createFileRoute('/admin/apps')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: z.object({
    status: z.enum(['approved', 'suspended', 'rejected', 'all']).optional().catch(undefined),
    q: z.coerce.string().trim().optional().catch(undefined),
  }),
  loader: async ({ context: { queryClient } }) => {
    if ((await queryClient.ensureQueryData(appsQuery())).kind === 'not-found') throw notFound()
    return { today: utcToday() }
  },
  component: AdminApps,
})
