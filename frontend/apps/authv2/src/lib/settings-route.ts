import { notFound, redirect, type ParsedLocation } from '@tanstack/react-router'
import { continuation, withReturnTo } from './identity'
import { getApps, getConnections } from './oauth'
import { accountSearch, type AccountSearch } from './search'
import type { Identity } from './session'

/** Settings route options shared by `/`, the identity API's recovery target, and `/settings`. */
export const settingsRoute = {
  validateSearch: accountSearch,
  head: () => ({ meta: [{ title: 'Account settings · Tadoku' }] }),
  beforeLoad: ({ context, location }: { context: { identity: Identity }; location: ParsedLocation }) => {
    const { identity } = context
    if (identity.status !== 'ready' || identity.session.account) return
    const search = accountSearch(location.search)
    const next = continuation(search.return_to, identity.origin)
    const settings = location.pathname === '/settings'
    const page = `${identity.origin}${location.pathname}`
    const withTab = settings && search.tab
      ? continuation(withReturnTo(`${page}?tab=${search.tab}`, next), identity.origin)
      : undefined
    const here = withTab ?? continuation(withReturnTo(page, next), identity.origin)
    throw redirect({ href: settings || next ? withReturnTo('/login', here) : '/login' })
  },
  loaderDeps: ({ search }: { search: AccountSearch }) => ({ apps: search.tab === 'apps' }),
  // Connected apps, which also tell whether the account has the Apps tab, and on that tab the account's own apps.
  loader: async ({ context, deps }: { context: { identity: Identity }; deps: { apps: boolean } }) => {
    const unavailable = { status: 'unavailable' as const }
    const readAt = Date.now()
    if (context.identity.status !== 'ready') return { connections: unavailable, apps: unavailable, readAt }
    const [connections, apps] = await Promise.all([getConnections(), deps.apps ? getApps() : Promise.resolve(unavailable)])
    return { connections, apps, readAt }
  },
}

/**
 * The Apps pages' guard. The API hides Apps from a guest while oauth-apps is off for guests, so those pages answer 404
 * as before they existed; otherwise a guest logs in first.
 */
export async function appsBeforeLoad(options: { context: { identity: Identity }; location: ParsedLocation }) {
  const { identity } = options.context
  if (identity.status === 'ready' && !identity.session.account && (await getConnections()).status === 'hidden') throw notFound()
  settingsRoute.beforeLoad(options)
}

/** Sends an old Apps link to Settings → Apps; while oauth-apps is off for the account, it stays a 404. */
export async function appsRedirect(options: { context: { identity: Identity }; location: ParsedLocation }, href: string): Promise<never> {
  await appsBeforeLoad(options)
  if ((await getConnections()).status === 'hidden') throw notFound()
  throw redirect({ href })
}
