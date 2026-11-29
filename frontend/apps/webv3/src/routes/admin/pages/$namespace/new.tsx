import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminContentEditor } from '../../../../components/AdminContentEditor'
import { namespacePattern } from '../../../../lib/admin-content'

export const Route = createFileRoute('/admin/pages/$namespace/new')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'New page · Admin · Tadoku' }] }),
  loader: ({ params }) => {
    if (!namespacePattern.test(params.namespace)) throw notFound()
  },
  component: function NewPage() {
    const { namespace } = Route.useParams()
    return <AdminContentEditor kind="pages" namespace={namespace} />
  },
})
