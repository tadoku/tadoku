import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminContentList } from '../../../components/AdminContentList'
import { contentListQuery, namespacePattern } from '../../../lib/admin-content'
import { z } from '../../../lib/zod'

/** A namespace's posts, kept beside the open post; the list's page stays in the address of every post. */
export const Route = createFileRoute('/admin/posts/$namespace')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: z.object({ page: z.coerce.number().int().min(1).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  loader: async ({ context: { queryClient }, params, deps }) => {
    if (!namespacePattern.test(params.namespace)) throw notFound()
    // The namespace picker reads its namespaces itself, so the list doesn't wait for them.
    await queryClient.ensureQueryData(contentListQuery('posts', params.namespace, deps.page))
  },
  component: function Posts() {
    const { namespace } = Route.useParams()
    const { page } = Route.useLoaderDeps()
    return <AdminContentList kind="posts" namespace={namespace} page={page} />
  },
})
