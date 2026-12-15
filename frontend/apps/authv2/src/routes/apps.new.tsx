import { createFileRoute, notFound } from '@tanstack/react-router'
import { LoadFailed } from '../components/Apps'
import { AppForm } from '../components/AppForm'
import { appSearch, getApps, settingsBack } from '../lib/oauth'
import { appsBeforeLoad } from '../lib/settings-route'

export const Route = createFileRoute('/apps/new')({
  validateSearch: appSearch,
  head: () => ({ meta: [{ title: 'Create app · Tadoku' }] }),
  beforeLoad: appsBeforeLoad,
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
  if (!available) return <LoadFailed title="Create app" message="We couldn’t load your apps" back={settingsBack} />
  return <AppForm search={search} />
}
