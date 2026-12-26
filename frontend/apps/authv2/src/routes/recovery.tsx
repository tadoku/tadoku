import { createFileRoute } from '@tanstack/react-router'
import { Recovery } from '../components/Recovery'
import { accountSearch } from '../lib/search'

export const Route = createFileRoute('/recovery')({
  validateSearch: accountSearch,
  head: ({ match }) => ({
    meta: [{ title: match.search.sent ? 'Check your email · Tadoku' : 'Reset your password · Tadoku' }],
  }),
  component: RouteComponent,
})

function RouteComponent() {
  return <Recovery search={Route.useSearch()} />
}
