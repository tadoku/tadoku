import { createFileRoute, notFound } from '@tanstack/react-router'
import { LoadFailed } from '../components/Apps'
import { AppPage } from '../components/YourApps'
import { appSearch, getApp, isAppId } from '../lib/oauth'
import { settingsRoute } from '../lib/settings-route'

export const Route = createFileRoute('/apps/$id')({
  validateSearch: appSearch,
  head: () => ({ meta: [{ title: 'Your apps · Tadoku' }] }),
  beforeLoad: settingsRoute.beforeLoad,
  loader: async ({ params }) => {
    if (!isAppId(params.id)) throw notFound()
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
