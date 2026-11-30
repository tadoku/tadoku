import { useQuery } from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { Button, EmptyState } from 'paper-ui'
import { AnnouncementEditor } from '../../../../../components/AnnouncementEditor'
import { announcementQuery } from '../../../../../lib/admin-announcements'
import { namespacePattern, serverNow } from '../../../../../lib/admin-content'
import { z } from '../../../../../lib/zod'

export const Route = createFileRoute('/admin/announcements/$namespace/$id/edit')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Edit announcement · Admin · Tadoku' }] }),
  loader: async ({ context: { queryClient }, params }) => {
    if (!namespacePattern.test(params.namespace) || !z.guid().safeParse(params.id).success) throw notFound()
    const announcement = await queryClient.ensureQueryData(announcementQuery(params.namespace, params.id))
    if (announcement.kind === 'not-found') throw notFound()
    return { now: await serverNow() }
  },
  component: function EditAnnouncement() {
    const { namespace, id } = Route.useParams()
    const { now } = Route.useLoaderData()
    const announcement = useQuery(announcementQuery(namespace, id))
    if (announcement.data?.kind === 'found') return <AnnouncementEditor namespace={namespace} saved={{ announcement: announcement.data.data, now }} />
    return (
      <EmptyState
        headingLevel={1}
        title="This announcement couldn’t be loaded"
        description="Try loading it again."
        actions={<Button loading={announcement.isFetching} onClick={() => void announcement.refetch()}>Try again</Button>}
      />
    )
  },
})
