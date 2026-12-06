import { createFileRoute } from '@tanstack/react-router'
import { AdminUserAudit } from '../../../../components/AdminUserAudit'
import { userTabSearch } from '../../../../lib/admin-user-tabs'
import { auditCategories } from '../../../../lib/admin-users'

export const Route = createFileRoute('/admin/users/$id/audit')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  ...userTabSearch(auditCategories),
  component: function UserAudit() {
    const { filter, tabPage } = Route.useSearch()
    return <AdminUserAudit id={Route.useParams().id} category={filter} page={tabPage} />
  },
})
