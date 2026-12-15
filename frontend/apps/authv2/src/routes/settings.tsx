import { createFileRoute } from '@tanstack/react-router'
import { Settings } from '../components/Settings'
import { settingsRoute } from '../lib/settings-route'

export const Route = createFileRoute('/settings')({
  ...settingsRoute,
  component: RouteComponent,
})

function RouteComponent() {
  const { connections, apps, readAt } = Route.useLoaderData()
  return <Settings search={Route.useSearch()} connections={connections} apps={apps} readAt={readAt} />
}
