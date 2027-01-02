import { hashKey, queryOptions, type Query, type QueryClient } from '@tanstack/react-query'
import { redirect, rootRouteId, useHydrated, useLoaderData, useRouterState } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getPageUrls } from './links'
import { adminKeys } from './management-keys'

export type Viewer =
  | { status: 'anonymous' }
  | { status: 'signed-in'; userId: string; displayName: string; role: 'user' | 'admin' }
  | { status: 'banned'; userId: string; displayName: string }
  | { status: 'unavailable' }

export const getViewer = createServerFn({ method: 'GET' }).handler(async (): Promise<Viewer> => {
  const { readViewer } = await import('./session.server')
  return readViewer()
})

export const viewerQueryOptions = () => queryOptions({
  queryKey: ['viewer'],
  queryFn: () => getViewer(),
  staleTime: 30_000,
})

/**
 * The viewer, read afresh for the admin pages on every navigation, given the router's `cause`. A move between admin
 * pages (`stay`) by a browser that already knows an administrator gets that answer at once, so the read runs alongside
 * the page's own reads instead of before them; entering the admin, and anyone else, waits for it. A preload, such as
 * on hovering a link, uses the viewer already read, however old, so only navigating checks access again.
 */
export function recheckAdminViewer(queryClient: QueryClient, cause: 'preload' | 'enter' | 'stay'): Promise<Viewer> {
  if (cause === 'preload') return queryClient.ensureQueryData(viewerQueryOptions())

  const fresh = { ...viewerQueryOptions(), staleTime: 0 }
  const known = queryClient.getQueryData(fresh.queryKey)
  if (cause === 'enter' || known?.status !== 'signed-in' || known.role !== 'admin') return queryClient.fetchQuery(fresh)
  void queryClient.prefetchQuery(fresh)
  return Promise.resolve(known)
}

/**
 * Spread into a read whose answer depends on who is signed in while its key doesn't name them, so that
 * `resetReadsOnViewerChange` resets it for the next viewer.
 */
export const perViewer = { meta: { perViewer: true } }

/**
 * Resets every `perViewer` read whenever the viewer read names a different viewer than before, so no page shows data
 * read for the previous one. Call it once for each `QueryClient`, before it reads.
 */
export function resetReadsOnViewerChange(queryClient: QueryClient) {
  const cache = queryClient.getQueryCache()
  const viewerHash = hashKey(viewerQueryOptions().queryKey)
  const reset = (reads: Set<Query>) => void queryClient.resetQueries({ predicate: read => reads.has(read) })
  // Reads in flight when the viewer changed may answer for either viewer. Their data is dropped at once and they reset
  // again once they settle: cancelling them instead would fail a loader awaiting one.
  const settling = new Set<Query>()
  let current: string | undefined

  cache.subscribe(({ query }) => {
    if (settling.has(query) && query.state.fetchStatus === 'idle') {
      settling.delete(query)
      reset(new Set([query]))
    }
    if (query.queryHash !== viewerHash || query.state.data === undefined) return

    const next = JSON.stringify(query.state.data)
    if (current !== undefined && next !== current) {
      const reads = cache.findAll({
        predicate: read => read.meta?.perViewer === true || read.queryKey[0] === adminKeys.all[0],
      })
      for (const read of reads.filter(read => read.state.fetchStatus !== 'idle')) {
        settling.add(read)
        read.setState({ ...read.state, data: undefined, dataUpdatedAt: 0, error: null, status: 'pending' })
      }
      reset(new Set(reads.filter(read => !settling.has(read))))
    }
    current = next
  })
}

/** The authv2 login URL on `accountUrl` that returns to `returnTo`. */
export const loginHref = (accountUrl: string, returnTo: string) => `${accountUrl}/login?return_to=${encodeURIComponent(returnTo)}`

/** A redirect to authv2's login that returns to `location`, for a loader or `beforeLoad` to throw. */
export async function loginRedirect(location: { href: string }) {
  const { accountUrl, pageUrl } = await getPageUrls()
  return redirect({ href: loginHref(accountUrl, new URL(location.href, pageUrl).href), reloadDocument: true })
}

/** The authv2 login URL that returns to the current page. */
export function useLoginUrl() {
  return useAccountUrls().login
}

/** The authv2 login, registration and settings URLs, each returning to the current page. */
export function useAccountUrls() {
  const { accountUrl, pageUrl } = useLoaderData({ from: rootRouteId })
  const hydrated = useHydrated()
  // Re-render on every navigation: in the browser the return URL is the full current URL, fragment included, which
  // the server never receives.
  useRouterState({ select: state => state.location.href })

  const current = hydrated ? window.location.href : pageUrl
  const returnTo = encodeURIComponent(current)
  return {
    login: loginHref(accountUrl, current),
    register: `${accountUrl}/register?return_to=${returnTo}`,
    settings: `${accountUrl}/settings?return_to=${returnTo}`,
  }
}
