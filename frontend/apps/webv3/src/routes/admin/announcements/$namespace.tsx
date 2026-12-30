import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminAnnouncements } from '../../../components/AdminAnnouncements'
import { announcementListQuery } from '../../../lib/admin-announcements'
import { namespacePattern, serverNow } from '../../../lib/admin-content'
import { z } from '../../../lib/zod'

/** A namespace's announcements, kept beside the open one; the list's page stays in the address of every announcement. */
export const Route = createFileRoute('/admin/announcements/$namespace')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: z.object({ page: z.coerce.number().int().min(1).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  loader: async ({ context: { queryClient }, params, deps }) => {
    if (!namespacePattern.test(params.namespace)) throw notFound()
    const [, now] = await Promise.all([
      queryClient.ensureQueryData(announcementListQuery(params.namespace, deps.page)),
      serverNow(),
    ])
    return { now }
  },
  component: function Announcements() {
    const { namespace } = Route.useParams()
    const { page } = Route.useLoaderDeps()
    const { now } = Route.useLoaderData()
    return <AdminAnnouncements namespace={namespace} page={page} now={now} />
  },
})
