import { createFileRoute, redirect } from '@tanstack/react-router'

// The old admin's address for the section; it opens the default namespace.
export const Route = createFileRoute('/admin/pages/')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/pages/$namespace', params: { namespace: 'tadoku' } })
  },
})
