import { notFound, redirect, type ParsedLocation } from '@tanstack/react-router'
import { continuation, withReturnTo } from './identity'
import { getConnections } from './oauth'
import { accountSearch } from './search'
import type { Identity } from './session'

/** Settings route options shared by `/`, the identity API's recovery target, and `/settings`. */
export const settingsRoute = {
  validateSearch: accountSearch,
  head: () => ({ meta: [{ title: 'Account settings · Tadoku' }] }),
  beforeLoad: ({ context, location }: { context: { identity: Identity }; location: ParsedLocation }) => {
    const { identity } = context
    if (identity.status !== 'ready' || identity.session.account) return
    const next = continuation(accountSearch(location.search).return_to, identity.origin)
    const here = withReturnTo(`${identity.origin}${location.pathname}`, next)
    throw redirect({ href: next && continuation(here, identity.origin) ? withReturnTo('/login', here) : '/login' })
  },
  // Connected apps' count, which also tells whether the account has the Apps tab.
  loader: ({ context }: { context: { identity: Identity } }) =>
    context.identity.status === 'ready' ? getConnections() : Promise.resolve({ status: 'unavailable' as const }),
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
