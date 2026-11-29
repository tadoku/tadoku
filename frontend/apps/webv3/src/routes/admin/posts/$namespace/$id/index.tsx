import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminContentPreview } from '../../../../../components/AdminContentPreview'
import { contentItemQuery, contentVersionsQuery, namespacePattern, serverNow } from '../../../../../lib/admin-content'
import { z } from '../../../../../lib/zod'

export const Route = createFileRoute('/admin/posts/$namespace/$id/')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Post · Admin · Tadoku' }] }),
  loader: async ({ context: { queryClient }, params }) => {
    if (!namespacePattern.test(params.namespace) || !z.guid().safeParse(params.id).success) throw notFound()
    await Promise.all([
      queryClient.ensureQueryData(contentItemQuery('posts', params.namespace, params.id)),
      queryClient.ensureQueryData(contentVersionsQuery('posts', params.namespace, params.id)),
    ])
    return { now: await serverNow() }
  },
  component: function PostPreview() {
    const { namespace, id } = Route.useParams()
    const { now } = Route.useLoaderData()
    return <AdminContentPreview kind="posts" namespace={namespace} id={id} now={now} />
  },
})
