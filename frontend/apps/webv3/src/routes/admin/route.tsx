import { useQuery } from '@tanstack/react-query'
import { Outlet, createFileRoute, notFound, rootRouteId } from '@tanstack/react-router'
import { AdminShell } from '../../components/AdminShell'
import { AppShell } from '../../components/AppShell'
import { ErrorView, NotFoundView, PendingView } from '../../components/StatusViews'
import { appsQuery } from '../../lib/admin-apps'
import { moderationContests } from '../../lib/admin-moderation'
import { readSidebarCollapsed } from '../../lib/admin-sidebar'
import { noindex } from '../../lib/page-meta'
import { pageUnavailable } from '../../lib/page-status'
import { loginRedirect, recheckAdminViewer, viewerQueryOptions } from '../../lib/session'

/**
 * Admin pages, for administrators only. Visitors who aren't signed in are sent to log in; every other account gets the
 * site's not-found page, so the admin pages and their reads never run for them. Every admin navigation reads the
 * viewer afresh, and an open admin page closes when a viewer refresh ends admin access. Admin server functions check
 * again with `adminOnly`.
 */
export const Route = createFileRoute('/admin')({
  head: () => ({ meta: [noindex] }),
  beforeLoad: async ({ context, location, cause }) => {
    // `AdminLayout` closes the page if a re-check running alongside the page's reads ends admin access.
    const viewer = await recheckAdminViewer(context.queryClient, cause)
    if (viewer.status === 'signed-in' && viewer.role === 'admin') return
    if (viewer.status === 'unavailable') pageUnavailable(context.queryClient, viewerQueryOptions())
    if (viewer.status === 'anonymous') throw await loginRedirect(location)
    throw notFound({ routeId: rootRouteId })
  },
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  // Resolve both gated sidebar links before rendering the frame.
  loader: async ({ context: { queryClient } }) => {
    const [sidebarCollapsed] = await Promise.all([
      readSidebarCollapsed(),
      queryClient.prefetchQuery(appsQuery()),
      queryClient.prefetchQuery(moderationContests()),
    ])
    return { sidebarCollapsed }
  },
  component: AdminLayout,
  pendingComponent: AdminPending,
  notFoundComponent: () => <AdminShell><NotFoundView /></AdminShell>,
  errorComponent: props => <AppShell><ErrorView {...props} /></AppShell>,
})

/**
 * While the admin checks access and loads, an account already known as an administrator sees the admin frame, with the
 * header's loading rail; anyone else sees the site's frame and its loading view. Moves between admin pages keep the
 * page on screen instead; see `AdminShell`.
 */
function AdminPending() {
  const { data: viewer } = useQuery(viewerQueryOptions())
  if (viewer?.status !== 'signed-in' || viewer.role !== 'admin') return <AppShell><PendingView /></AppShell>
  return <AdminShell><p role="status" className="text-muted">Loading admin…</p></AdminShell>
}

function AdminLayout() {
  const { data: viewer, isError } = useQuery({ ...viewerQueryOptions(), refetchOnWindowFocus: 'always' })
  // A failed refresh keeps the last answer cached, so it closes the page too rather than trusting that answer.
  if (isError || viewer?.status !== 'signed-in' || viewer.role !== 'admin') return <AppShell><NotFoundView /></AppShell>
  return <AdminShell><Outlet /></AdminShell>
}
