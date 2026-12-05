import { createFileRoute, redirect } from '@tanstack/react-router'

// The old editor address; an announcement opens in its editor now.
export const Route = createFileRoute('/admin/announcements/$namespace/$id/edit')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/admin/announcements/$namespace/$id', params, replace: true })
  },
})
