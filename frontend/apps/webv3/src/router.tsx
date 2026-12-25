import { QueryClient } from '@tanstack/react-query'
import { createRouter } from '@tanstack/react-router'
import { getGlobalStartContext } from '@tanstack/react-start'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { routeAnnouncerId } from './components/AppShell'
import { ErrorView, PendingView } from './components/StatusViews'
import { parseSearch, stringifySearch } from './lib/search'
import { resetReadsOnViewerChange } from './lib/session'
import { routeTree } from './routeTree.gen'

/** How long a different page may load before a skeleton takes the old one's place. */
const pendingMs = 400

/** Pages whose tabs, periods or page numbers have addresses of their own. */
const pages = [
  /^\/leaderboard(?=\/)/,
  /^\/contests(?=\/(official|user-contests|joined|my-contests)(\/|$))/,
  /^\/contests\/[^/]+(?=\/(leaderboard|updates)(\/|$))/,
  /^\/contests\/[^/]+\/profile\/[^/]+/,
  /^\/profile\/[^/]+/,
  /^\/blog(?=(\/\d+)?$)/,
]

/** The page a path belongs to, without its tab, period or page number. */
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
  // Another tab, period, page number or filter of the page on screen keeps it there, marked busy, until the next one is
  // ready. So does the activity form, until the log it saved is.
  if (typeof document !== 'undefined') router.subscribe('onBeforeNavigate', ({ fromLocation, toLocation }) => {
    const [from, to] = [fromLocation?.pathname, toLocation.pathname]
    const samePage = from && (pageOf(from) === pageOf(to) || (from === '/logs/new' && to.startsWith('/logs/')))
    router.options.defaultPendingMs = samePage ? Infinity : pendingMs
  })
  if (typeof document !== 'undefined') router.subscribe('onResolved', ({ fromLocation, pathChanged }) => {
    // oxlint-disable-next-line paper/no-effect -- Defer focus and announcement until the resolved route has painted.
    if (fromLocation && pathChanged) requestAnimationFrame(() => setTimeout(arrive))
  })
  return router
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

/**
 * After a client navigation, moves focus to the new page's title, or its main region without one, and announces the
 * page title, as a full page load would for keyboard and screen reader users. The first load keeps the browser's focus,
 * and so does a control inside `data-keeps-focus` that stays on the page, such as a leaderboard's Filters trigger.
 */
function arrive() {
  const target = document.querySelector<HTMLElement>('main h1') ?? document.querySelector<HTMLElement>('main')
  if (target && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
  if (!document.activeElement?.closest('[data-keeps-focus]')) target?.focus({ preventScroll: true })
  const announcer = document.getElementById(routeAnnouncerId)
  if (announcer) announcer.textContent = document.title
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
