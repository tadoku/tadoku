import { createFileRoute, redirect } from '@tanstack/react-router'

// The legacy permanent redirect.
export const Route = createFileRoute('/_site/contests/')({
  beforeLoad: () => {
    throw redirect({ href: '/contests/official', statusCode: 308 })
  },
})
