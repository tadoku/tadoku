import { createFileRoute } from '@tanstack/react-router'
import { AdminContentEditor } from '../../../../components/AdminContentEditor'
import { serverNow } from '../../../../lib/admin-content'

export const Route = createFileRoute('/admin/posts/$namespace/new')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'New post · Admin · Tadoku' }] }),
  loader: async () => ({ now: await serverNow() }),
  component: function NewPost() {
    const { namespace } = Route.useParams()
    const { now } = Route.useLoaderData()
    return <AdminContentEditor kind="posts" namespace={namespace} now={now} />
  },
})
