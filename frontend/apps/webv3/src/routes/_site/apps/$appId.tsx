import { useQuery } from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { EmptyState, StatusTag, Surface } from 'paper-ui'
import { AppLink } from '../../../components/router-link'
import { PendingView } from '../../../components/StatusViews'
import { appProfileQuery } from '../../../lib/app-profile'
import { useLinks } from '../../../lib/links'
import { noindex } from '../../../lib/page-meta'
import { pageUnavailable } from '../../../lib/page-status'
import { z } from '../../../lib/zod'

export const Route = createFileRoute('/_site/apps/$appId')({
  loader: async ({ context, params }) => {
    if (!z.guid().safeParse(params.appId).success) throw notFound()
    const query = appProfileQuery(params.appId)
    const profile = await context.queryClient.ensureQueryData(query)
    if (profile.kind === 'not-found') throw notFound()
    if (profile.kind === 'unavailable') pageUnavailable(context.queryClient, query)
    return { name: profile.data.name }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.name ?? 'App unavailable'} · Tadoku` }, noindex] }),
  component: AppPage,
  notFoundComponent: AppUnavailable,
})

function AppUnavailable() {
  return <EmptyState headingLevel={1} title="App unavailable" />
}

function AppPage() {
  const links = useLinks()
  const { data, isPending } = useQuery(appProfileQuery(Route.useParams().appId))
  if (isPending) return <PendingView />
  if (data?.kind !== 'found') return <AppUnavailable />
  const app = data.data
  return (
    <Surface className="mx-auto grid max-w-article gap-6 p-6 max-sm:p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="m-0 wrap-anywhere">{app.name}</h1>
          <p className="m-0 mt-1 text-muted">by <AppLink href={links.profile(app.owner_id)}>{app.owner_display_name}</AppLink></p>
        </div>
        <StatusTag tone={app.reviewed ? 'success' : 'warning'}>
          {app.reviewed ? 'Reviewed by Tadoku' : 'Not reviewed by Tadoku'}
        </StatusTag>
      </header>
      <section className="border-t border-rule pt-5">
        <h2 className="m-0 font-body text-body font-semibold">Permissions this app can request</h2>
        <ul className="mb-0 mt-3 grid gap-2 ps-5">
          {app.scopes.includes('profile:read') ? <li>Read your user ID and display name</li> : null}
          {app.scopes.includes('logs:read') ? <li>Read and export logs</li> : null}
          {app.scopes.includes('logs:write') ? (
            <>
              <li>Add, edit and delete logs</li>
              <li>Choose which logs count toward contests a learner has joined</li>
            </>
          ) : null}
        </ul>
      </section>
    </Surface>
  )
}
