import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminContentList } from '../../../../components/AdminContentList'
import { contentListQuery, namespacePattern, serverNow } from '../../../../lib/admin-content'
import { z } from '../../../../lib/zod'

export const Route = createFileRoute('/admin/posts/$namespace/')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Posts · Admin · Tadoku' }] }),
  validateSearch: z.object({ page: z.coerce.number().int().min(1).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  loader: async ({ context: { queryClient }, params, deps }) => {
    if (!namespacePattern.test(params.namespace)) throw notFound()
    await queryClient.ensureQueryData(contentListQuery('posts', params.namespace, deps.page))
    return { now: await serverNow() }
  },
  component: function PostsList() {
    const { namespace } = Route.useParams()
    const { page } = Route.useLoaderDeps()
    const { now } = Route.useLoaderData()
    return <AdminContentList kind="posts" namespace={namespace} page={page} now={now} />
  },
})
