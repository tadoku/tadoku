import { createFileRoute, notFound } from '@tanstack/react-router'
import { OAuthError } from '../components/Consent'
import { continuation } from '../lib/identity'
import { getConnections } from '../lib/oauth'
import { accountSearch } from '../lib/search'

/** Where a refused approval lands, with a retry of the request when it fits in the URL. */
export const Route = createFileRoute('/oauth/error')({
  validateSearch: accountSearch,
  loader: async () => {
    if ((await getConnections()).status === 'hidden') throw notFound()
  },
  component: RouteComponent,
})

function RouteComponent() {
  const { error, return_to } = Route.useSearch()
  const { origin } = Route.useRouteContext({ select: context => context.identity })
  const retry = continuation(return_to, origin)
  return <OAuthError code={error} decided retry={retry?.startsWith(`${origin}/oauth/authorize?`) ? retry : undefined} />
}
