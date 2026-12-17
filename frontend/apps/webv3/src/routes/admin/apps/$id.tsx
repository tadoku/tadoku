import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminApp } from '../../../components/AdminApp'
import { appQuery } from '../../../lib/admin-apps'
import { z } from '../../../lib/zod'

export const Route = createFileRoute('/admin/apps/$id')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'Application · Admin · Tadoku' }] }),
  loader: ({ context: { queryClient }, params }) => {
    if (!z.guid().safeParse(params.id).success) throw notFound()
    return queryClient.ensureQueryData(appQuery(params.id))
  },
  component: function AppPage() {
    return <AdminApp id={Route.useParams().id} />
  },
})
