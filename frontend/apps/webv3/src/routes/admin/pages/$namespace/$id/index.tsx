import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminContentPreview } from '../../../../../components/AdminContentPreview'
import { contentItemQuery, contentVersionsQuery, namespacePattern, serverNow } from '../../../../../lib/admin-content'
import { z } from '../../../../../lib/zod'

export const Route = createFileRoute('/admin/pages/$namespace/$id/')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Page · Admin · Tadoku' }] }),
  loader: async ({ context: { queryClient }, params }) => {
    if (!namespacePattern.test(params.namespace) || !z.guid().safeParse(params.id).success) throw notFound()
    await Promise.all([
      queryClient.ensureQueryData(contentItemQuery('pages', params.namespace, params.id)),
      queryClient.ensureQueryData(contentVersionsQuery('pages', params.namespace, params.id)),
    ])
    return { now: await serverNow() }
  },
  component: function PagePreview() {
    const { namespace, id } = Route.useParams()
    const { now } = Route.useLoaderData()
    return <AdminContentPreview kind="pages" namespace={namespace} id={id} now={now} />
  },
})
