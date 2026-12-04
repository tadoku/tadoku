import { createFileRoute, redirect } from '@tanstack/react-router'

// The old admin's editor address; a page opens in its editor now.
export const Route = createFileRoute('/admin/pages/$namespace/$id/edit')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/admin/pages/$namespace/$id', params, replace: true })
  },
})
