import { createFileRoute, notFound } from '@tanstack/react-router'
import { AdminUser } from '../../../components/AdminUser'
import { userQuery } from '../../../lib/admin-users'
import { z } from '../../../lib/zod'

export const Route = createFileRoute('/admin/users/$id')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'User · Admin · Tadoku' }] }),
  loader: ({ context: { queryClient }, params }) => {
    if (!z.guid().safeParse(params.id).success) throw notFound()
    return queryClient.ensureQueryData(userQuery(params.id))
  },
  component: function UserPage() {
    return <AdminUser id={Route.useParams().id} />
  },
})
