import { useQuery } from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { Button, EmptyState } from 'paper-ui'
import { AdminContentEditor } from '../../../../../components/AdminContentEditor'
import { contentItemQuery, namespacePattern, serverNow } from '../../../../../lib/admin-content'
import { z } from '../../../../../lib/zod'

export const Route = createFileRoute('/admin/posts/$namespace/$id/edit')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Edit post · Admin · Tadoku' }] }),
  loader: async ({ context: { queryClient }, params }) => {
    if (!namespacePattern.test(params.namespace) || !z.guid().safeParse(params.id).success) throw notFound()
    const item = await queryClient.ensureQueryData(contentItemQuery('posts', params.namespace, params.id))
    if (item.kind === 'not-found') throw notFound()
    return { now: await serverNow() }
  },
  component: function EditPost() {
    const { namespace, id } = Route.useParams()
    const { now } = Route.useLoaderData()
    const item = useQuery(contentItemQuery('posts', namespace, id))
    if (item.data?.kind === 'found') return <AdminContentEditor key={item.data.data.updatedAt} kind="posts" namespace={namespace} item={item.data.data} now={now} />
    return (
      <EmptyState
        headingLevel={1}
        title="This post couldn’t be loaded"
        description="Try loading it again."
        actions={<Button loading={item.isFetching} onClick={() => void item.refetch()}>Try again</Button>}
      />
    )
  },
})
