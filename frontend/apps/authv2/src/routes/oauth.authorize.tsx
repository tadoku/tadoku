import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { Consent, OAuthError } from '../components/Consent'
import { continuation, withReturnTo } from '../lib/identity'
import { getAuthorization } from '../lib/oauth'

/** An app's sign-in, opened by a full page load. Its query string goes to the API unchanged. */
export const Route = createFileRoute('/oauth/authorize')({
  loader: async ({ context: { identity } }) => {
    const { query, ...authorization } = await getAuthorization()
    if (authorization.status === 'login') {
      const login = authorization.reauth ? '/login?reauth=1' : '/login'
      throw redirect({ href: withReturnTo(login, continuation(`${identity.origin}/oauth/authorize?${query}`, identity.origin)) })
    }
    if (authorization.status === 'hidden') throw notFound()
    if (authorization.status === 'redirect') throw redirect({ href: authorization.location })
    return { authorization, query }
  },
  head: () => ({ meta: [{ title: 'Connect an app · Tadoku' }] }),
  component: RouteComponent,
})

function RouteComponent() {
  const { authorization, query } = Route.useLoaderData()
  const { origin } = Route.useRouteContext({ select: context => context.identity })
  if (authorization.status === 'consent') {
    if (authorization.consent.full) return <OAuthError code="app_full" decided app={authorization.consent.app_name} />
    return <Consent consent={authorization.consent} query={query} />
  }
  const retry = `${origin}/oauth/authorize?${query}`
  if (authorization.status === 'refused') {
    return <OAuthError code={authorization.code} decided={!!authorization.decided} app={authorization.app} retry={retry} />
  }
  return <OAuthError code="unavailable" decided retry={retry} />
}
