import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminContentDocument } from '../../../../../components/AdminContentDocument'
import { contentItemQuery, namespacePattern, serverNow } from '../../../../../lib/admin-content'
import { z } from '../../../../../lib/zod'

export const Route = createFileRoute('/admin/posts/$namespace/$id/')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Post · Admin · Tadoku' }] }),
  loader: async ({ context: { queryClient }, params }) => {
    if (!namespacePattern.test(params.namespace) || !z.guid().safeParse(params.id).success) throw notFound()
    await queryClient.ensureQueryData(contentItemQuery('posts', params.namespace, params.id))
    return { now: await serverNow() }
  },
  component: function PostEditor() {
    const { namespace, id } = Route.useParams()
    const { now } = Route.useLoaderData()
    return <AdminContentDocument kind="posts" namespace={namespace} id={id} now={now} />
  },
})
