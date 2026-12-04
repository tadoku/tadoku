import { createFileRoute, redirect } from '@tanstack/react-router'

// The old admin's editor address; a post opens in its editor now.
export const Route = createFileRoute('/admin/posts/$namespace/$id/edit')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/admin/posts/$namespace/$id', params, replace: true })
  },
})
