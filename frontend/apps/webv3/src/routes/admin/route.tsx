import { useQuery } from '@tanstack/react-query'
import { Outlet, createFileRoute, notFound, rootRouteId } from '@tanstack/react-router'
import { AdminShell } from '../../components/AdminShell'
import { AppShell } from '../../components/AppShell'
import { ErrorView, NotFoundView } from '../../components/StatusViews'
import { getSidebarCollapsed } from '../../lib/admin-sidebar'
import { noindex } from '../../lib/page-meta'
import { pageUnavailable } from '../../lib/page-status'
import { loginRedirect, viewerQueryOptions } from '../../lib/session'

/**
 * Admin pages, for administrators only. Visitors who aren't signed in are sent to log in; every other account gets the
 * site's not-found page, so the admin pages and their reads never run for them. Every admin navigation reads the
 * viewer afresh, and an open admin page closes when a viewer refresh ends admin access. Admin server functions check
 * again with `adminOnly`.
 */
export const Route = createFileRoute('/admin')({
  head: () => ({ meta: [noindex] }),
  beforeLoad: async ({ context, location }) => {
    const viewer = await context.queryClient.fetchQuery({ ...viewerQueryOptions(), staleTime: 0 })
    if (viewer.status === 'signed-in' && viewer.role === 'admin') return
    if (viewer.status === 'unavailable') pageUnavailable(context.queryClient, viewerQueryOptions())
    if (viewer.status === 'anonymous') throw await loginRedirect(location)
    throw notFound({ routeId: rootRouteId })
  },
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  // Read once per visit; toggling keeps the state in the shell and the cookie.
  loader: async () => ({ sidebarCollapsed: await getSidebarCollapsed() }),
  staleTime: Infinity,
  component: AdminLayout,
  notFoundComponent: () => <AdminShell><NotFoundView /></AdminShell>,
  errorComponent: props => <AppShell><ErrorView {...props} /></AppShell>,
})

function AdminLayout() {
  const { data: viewer, isError } = useQuery({ ...viewerQueryOptions(), refetchOnWindowFocus: 'always' })
  // A failed refresh keeps the last answer cached, so it closes the page too rather than trusting that answer.
  if (isError || viewer?.status !== 'signed-in' || viewer.role !== 'admin') return <AppShell><NotFoundView /></AppShell>
  return <AdminShell><Outlet /></AdminShell>
}
