import { createFileRoute, redirect } from '@tanstack/react-router'

// The Profile tab's address, now that the inspector holds the profile: it opens Contests, keeping the list's search.
export const Route = createFileRoute('/admin/users/$id/')({
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: '/admin/users/$id/contests', params, search, replace: true })
  },
})
