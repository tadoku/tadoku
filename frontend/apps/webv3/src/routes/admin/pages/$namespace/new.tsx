import { createFileRoute } from '@tanstack/react-router'
import { AdminContentEditor } from '../../../../components/AdminContentEditor'
import { loadCodeEditor } from '../../../../components/code-editor'
import { z } from '../../../../lib/zod'

export const Route = createFileRoute('/admin/pages/$namespace/new')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: z.object({
    tab: z.enum(['preview']).optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: 'New page · Admin · Tadoku' }] }),
  // A new document has no publication time to compare with the clock, so it waits for no read.
  loader: () => void loadCodeEditor(),
  component: function NewPage() {
    const { namespace } = Route.useParams()
    return <AdminContentEditor kind="pages" namespace={namespace} />
  },
})
