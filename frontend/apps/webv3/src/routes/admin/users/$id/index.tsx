import { createFileRoute } from '@tanstack/react-router'
import { AdminUserProfile } from '../../../../components/AdminUser'

export const Route = createFileRoute('/admin/users/$id/')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  component: function UserProfile() {
    return <AdminUserProfile id={Route.useParams().id} />
  },
})
