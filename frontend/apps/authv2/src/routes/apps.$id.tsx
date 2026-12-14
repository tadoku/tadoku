import { createFileRoute, notFound } from '@tanstack/react-router'
import { LoadFailed } from '../components/Apps'
import { AppPage } from '../components/YourApps'
import { appSearch, getApp, isAppId } from '../lib/oauth'
import { appsBeforeLoad } from '../lib/settings-route'

export const Route = createFileRoute('/apps/$id')({
  validateSearch: appSearch,
  head: () => ({ meta: [{ title: 'Your apps · Tadoku' }] }),
  beforeLoad: appsBeforeLoad,
  loader: async ({ params, context }) => {
    if (!isAppId(params.id)) throw notFound()
    // During an identity outage the page can't show the app, so it leaves a native create's secret for the next load.
    if (context.identity.status !== 'ready') return { app: { status: 'unavailable' as const }, secret: undefined, readAt: Date.now() }
    const { app, secret } = await getApp({ data: params.id })
    if (app.status === 'hidden') throw notFound()
    return { app, secret, readAt: Date.now() }
  },
  component: RouteComponent,
})

function RouteComponent() {
  const { app, secret, readAt } = Route.useLoaderData()
  const search = Route.useSearch()
  if (app.status !== 'ready') return <LoadFailed title="Your apps" message="We couldn’t load your apps" back={{ href: '/apps', label: 'Back to your apps' }} />
  return <AppPage key={app.data.id} app={app.data} secret={secret} readAt={readAt} search={search} />
}
