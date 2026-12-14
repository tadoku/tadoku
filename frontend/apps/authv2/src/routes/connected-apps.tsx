import { createFileRoute, notFound } from '@tanstack/react-router'
import { ConnectedApps, LoadFailed } from '../components/Apps'
import { appSearch, getConnections, settingsBack } from '../lib/oauth'
import { settingsRoute } from '../lib/settings-route'

export const Route = createFileRoute('/connected-apps')({
  validateSearch: appSearch,
  head: () => ({ meta: [{ title: 'Connected apps · Tadoku' }] }),
  beforeLoad: settingsRoute.beforeLoad,
  loader: async () => {
    const connections = await getConnections()
    if (connections.status === 'hidden') throw notFound()
    return { connections, readAt: Date.now() }
  },
  component: RouteComponent,
})

function RouteComponent() {
  const { connections, readAt } = Route.useLoaderData()
  const search = Route.useSearch()
  if (connections.status !== 'ready') {
    return <LoadFailed title="Connected apps" message="We couldn’t load your connected apps" back={settingsBack} />
  }
  return <ConnectedApps connections={connections.data.connections} readAt={readAt} search={search} />
}
