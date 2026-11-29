import { createFileRoute, redirect } from '@tanstack/react-router'

// The old admin's address for the section; it opens the default namespace.
export const Route = createFileRoute('/admin/announcements/')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/announcements/$namespace', params: { namespace: 'tadoku' } })
  },
})
