import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminAnnouncements } from '../../../../components/AdminAnnouncements'
import { announcementListQuery } from '../../../../lib/admin-announcements'
import { namespacePattern, serverNow } from '../../../../lib/admin-content'
import { z } from '../../../../lib/zod'

export const Route = createFileRoute('/admin/announcements/$namespace/')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Announcements · Admin · Tadoku' }] }),
  validateSearch: z.object({ page: z.coerce.number().int().min(1).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  loader: async ({ context: { queryClient }, params, deps }) => {
    if (!namespacePattern.test(params.namespace)) throw notFound()
    await queryClient.ensureQueryData(announcementListQuery(params.namespace, deps.page))
    return { now: await serverNow() }
  },
  component: function AnnouncementsList() {
    const { namespace } = Route.useParams()
    const { page } = Route.useLoaderDeps()
    const { now } = Route.useLoaderData()
    return <AdminAnnouncements namespace={namespace} page={page} now={now} />
  },
})
