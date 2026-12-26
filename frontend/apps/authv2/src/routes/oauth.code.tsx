import { createFileRoute, notFound } from '@tanstack/react-router'
import { CodePage } from '../components/Consent'
import { getSignInPage } from '../lib/oauth'

const text = (value: unknown) => (typeof value === 'string' && value.length <= 512 ? value : undefined)

/** The code-page redirect target of paste-back sign-ins. */
export const Route = createFileRoute('/oauth/code')({
  validateSearch: (search: Record<string, unknown>) => ({ code: text(search.code), error: text(search.error) }),
  loader: async () => {
    const page = await getSignInPage()
    if (page.status === 'hidden') throw notFound()
    return { handOff: page.status === 'ready' ? page.data : null, readAt: Date.now() }
  },
  head: () => ({ meta: [{ title: 'Connect an app · Tadoku' }] }),
  component: RouteComponent,
})

function RouteComponent() {
  const { code, error } = Route.useSearch()
  return <CodePage code={code} error={error} {...Route.useLoaderData()} />
}
