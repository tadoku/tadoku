import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminContentDocument } from '../../../../../components/AdminContentDocument'
import { loadCodeEditor } from '../../../../../components/code-editor'
import { contentItemQuery, namespacePattern, serverNow } from '../../../../../lib/admin-content'
import { z } from '../../../../../lib/zod'

export const Route = createFileRoute('/admin/posts/$namespace/$id/')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: z.object({
    tab: z.enum(['preview', 'versions']).optional().catch(undefined),
    version: z.coerce.number().int().min(1).optional().catch(undefined),
    versionsPage: z.coerce.number().int().min(1).optional().catch(undefined),
  }).transform(search => (search.tab === 'versions'
    ? search
    : { ...search, version: undefined, versionsPage: undefined })),
  head: () => ({ meta: [{ title: 'Post · Admin · Tadoku' }] }),
  loader: async ({ context: { queryClient }, params }) => {
    if (!namespacePattern.test(params.namespace) || !z.guid().safeParse(params.id).success) throw notFound()
    // The editor's code and both reads load together rather than one after another.
    void loadCodeEditor()
    const [, now] = await Promise.all([
      queryClient.ensureQueryData(contentItemQuery('posts', params.namespace, params.id)),
      serverNow(),
    ])
    return { now }
  },
  component: function PostEditor() {
    const { namespace, id } = Route.useParams()
    const { now } = Route.useLoaderData()
    return <AdminContentDocument kind="posts" namespace={namespace} id={id} now={now} />
  },
})
