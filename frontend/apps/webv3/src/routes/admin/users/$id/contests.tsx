import { createFileRoute } from '@tanstack/react-router'
import { AdminUserContests } from '../../../../components/AdminUserContests'
import { userTabSearch } from '../../../../lib/admin-user-tabs'
import { userContestFilters } from '../../../../lib/admin-users'

export const Route = createFileRoute('/admin/users/$id/contests')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  ...userTabSearch(userContestFilters),
  component: function UserContests() {
    const { filter, tabPage } = Route.useSearch()
    return <AdminUserContests id={Route.useParams().id} filter={filter} page={tabPage} />
  },
})
