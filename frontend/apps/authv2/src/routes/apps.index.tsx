import { createFileRoute, notFound } from '@tanstack/react-router'
import { LoadFailed } from '../components/Apps'
import { YourApps } from '../components/YourApps'
import { getApps, settingsBack } from '../lib/oauth'
import { settingsRoute } from '../lib/settings-route'

export const Route = createFileRoute('/apps/')({
  head: () => ({ meta: [{ title: 'Your apps · Tadoku' }] }),
  beforeLoad: settingsRoute.beforeLoad,
  loader: async () => {
    const apps = await getApps()
    if (apps.status === 'hidden') throw notFound()
    return { apps, readAt: Date.now() }
  },
  component: RouteComponent,
})

function RouteComponent() {
  const { apps, readAt } = Route.useLoaderData()
  if (apps.status !== 'ready') return <LoadFailed title="Your apps" message="We couldn’t load your apps" back={settingsBack} />
  return <YourApps apps={apps.data.apps} readAt={readAt} />
}
