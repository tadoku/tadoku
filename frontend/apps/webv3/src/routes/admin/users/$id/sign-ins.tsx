import { createFileRoute } from '@tanstack/react-router'
import { AdminUserSignIns } from '../../../../components/AdminUserSignIns'
import { userTabSearch } from '../../../../lib/admin-user-tabs'

export const Route = createFileRoute('/admin/users/$id/sign-ins')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  // Sign-ins have no filters; only `?tabPage=` matters.
  ...userTabSearch(['all']),
  component: function UserSignIns() {
    return <AdminUserSignIns id={Route.useParams().id} page={Route.useSearch().tabPage} />
  },
})
