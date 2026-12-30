import { QueryClient } from '@tanstack/react-query'
import { createRouter } from '@tanstack/react-router'
import { getGlobalStartContext } from '@tanstack/react-start'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { reportRenderError } from 'paper-ui'
import { ErrorView, PendingView } from './components/StatusViews'
import { scheduleArrival } from './lib/arrival'
import { parseSearch, stringifySearch } from './lib/search'
import { resetReadsOnViewerChange } from './lib/session'
import { routeTree } from './routeTree.gen'

const pendingMs = 400

const pages = [
  /^\/leaderboard(?=\/)/,
  /^\/contests(?=\/(official|user-contests|joined|my-contests)(\/|$))/,
  /^\/contests\/[^/]+(?=\/(leaderboard|updates)(\/|$))/,
  /^\/contests\/[^/]+\/profile\/[^/]+/,
  /^\/profile\/[^/]+/,
  /^\/blog(?=(\/\d+)?$)/,
]

const pageOf = (path: string) => pages.map(page => page.exec(path)?.[0]).find(Boolean) ?? path

export function getRouter() {
  const queryClient = new QueryClient({
    defaultOptions: {
      dehydrate: {
        shouldDehydrateQuery: (query) => query.state.status !== 'pending',
      },
    },
  })
  resetReadsOnViewerChange(queryClient)

  const router = createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: 'intent',
    // Long enough that moving the mouse across a leaderboard's rows loads no profile.
    defaultPreloadDelay: 150,
    defaultErrorComponent: ErrorView,
    defaultOnCatch: reportRenderError,
    defaultPendingComponent: PendingView,
    defaultPendingMs: pendingMs,
    scrollRestoration: true,
    parseSearch,
    stringifySearch,
    ssr: { nonce: cspNonce() },
  })

  // The admin frame keeps the page on screen, marked busy, until the next admin page is ready, instead of a skeleton.
  for (const route of Object.values(router.routesById)) {
    if (route.id.startsWith('/admin/')) route.update({ pendingMs: Infinity })
  }
  setupRouterSsrQueryIntegration({ router, queryClient })
  if (typeof document !== 'undefined') router.subscribe('onBeforeNavigate', ({ fromLocation, toLocation }) => {
    const [from, to] = [fromLocation?.pathname, toLocation.pathname]
    const samePage = from && (pageOf(from) === pageOf(to) || (from === '/logs/new' && to.startsWith('/logs/')))
    router.options.defaultPendingMs = samePage ? Infinity : pendingMs
  })
  if (typeof document !== 'undefined') router.subscribe('onResolved', ({ fromLocation, toLocation, pathChanged }) => {
    if (!fromLocation) return
    if (pathChanged) scheduleArrival()
    else if (toLocation.hash === 'profile-contests' && contestPage(fromLocation.search) !== contestPage(toLocation.search)
      && router.state.matches.some(match => match.routeId === '/_site/profile/$id/statistics/{-$year}')) {
      scheduleArrival(undefined, '#profile-contests')
    }
  })
  return router
}

function contestPage({ contests }: Record<string, unknown>) {
  return typeof contests === 'number' && Number.isSafeInteger(contests) && contests > 0 ? contests : 1
}

/**
 * The request's CSP nonce from `start.ts`, on the server. The browser reads it back from the page's `csp-nonce` meta tag.
 * The router can be created before the request middleware runs, such as for a server function's redirect.
 */
function cspNonce() {
  try {
    return getGlobalStartContext()?.cspNonce
  } catch {
    return undefined
  }
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
