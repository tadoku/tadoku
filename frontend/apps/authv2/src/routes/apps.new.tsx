import { createFileRoute, notFound } from '@tanstack/react-router'
import { LoadFailed } from '../components/Apps'
import { AppForm } from '../components/YourApps'
import { appSearch, getApps } from '../lib/oauth'
import { settingsRoute } from '../lib/settings-route'

export const Route = createFileRoute('/apps/new')({
  validateSearch: appSearch,
  head: () => ({ meta: [{ title: 'New app · Tadoku' }] }),
  beforeLoad: settingsRoute.beforeLoad,
  // Your apps' read tells whether the account has Apps at all.
  loader: async () => {
    const apps = await getApps()
    if (apps.status === 'hidden') throw notFound()
    return { available: apps.status === 'ready' }
  },
  component: RouteComponent,
})

function RouteComponent() {
  const { available } = Route.useLoaderData()
  const search = Route.useSearch()
  if (!available) return <LoadFailed title="New app" message="We couldn’t load your apps" back={{ href: '/apps', label: 'Back to your apps' }} />
  return <AppForm search={search} />
}
