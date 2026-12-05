import { createFileRoute } from '@tanstack/react-router'
import { AdminUserLogs } from '../../../../components/AdminUserLogs'
import { userTabSearch } from '../../../../lib/admin-user-tabs'

export const Route = createFileRoute('/admin/users/$id/logs')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  // Logs have no filters; only `?tabPage=` matters.
  ...userTabSearch(['all']),
  component: function UserLogs() {
    return <AdminUserLogs id={Route.useParams().id} page={Route.useSearch().tabPage} />
  },
})
