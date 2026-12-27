import { createFileRoute } from '@tanstack/react-router'
import { Recovery } from '../components/Recovery'
import { RecoverySent } from '../components/StatusViews'
import { accountSearch } from '../lib/search'

export const Route = createFileRoute('/recovery')({
  validateSearch: accountSearch,
  head: ({ match }) => ({
    meta: [{ title: match.search.sent ? 'Check your email · Tadoku' : 'Reset your password · Tadoku' }],
  }),
  component: RouteComponent,
})

function RouteComponent() {
  const search = Route.useSearch()
  return search.sent ? <RecoverySent search={search} /> : <Recovery search={search} />
}
