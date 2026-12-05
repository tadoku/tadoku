import { createFileRoute, notFound } from '@tanstack/react-router'
import { AnnouncementDocument } from '../../../../../components/AnnouncementEditor'
import { loadCodeEditor } from '../../../../../components/code-editor'
import { announcementQuery } from '../../../../../lib/admin-announcements'
import { namespacePattern, serverNow } from '../../../../../lib/admin-content'
import { z } from '../../../../../lib/zod'

export const Route = createFileRoute('/admin/announcements/$namespace/$id/')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Announcement · Admin · Tadoku' }] }),
  loader: async ({ context: { queryClient }, params }) => {
    if (!namespacePattern.test(params.namespace) || !z.guid().safeParse(params.id).success) throw notFound()
    // The editor's code and both reads load together rather than one after another.
    void loadCodeEditor()
    const [, now] = await Promise.all([
      queryClient.ensureQueryData(announcementQuery(params.namespace, params.id)),
      serverNow(),
    ])
    return { now }
  },
  component: function AnnouncementPage() {
    const { namespace, id } = Route.useParams()
    const { now } = Route.useLoaderData()
    return <AnnouncementDocument namespace={namespace} id={id} now={now} />
  },
})
