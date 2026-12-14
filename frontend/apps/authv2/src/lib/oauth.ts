import { useLocation } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import type { IdentityOAuthApp, IdentityOAuthScope } from 'api-client'
import { continuation, isCode, isOperation, withReturnTo, type Code, type Operation } from './identity'
import { useIdentity } from './session'

/** A read of the identity OAuth operations; `hidden` while oauth-apps is off for the account. */
export type Read<T> = { readonly status: 'ready'; readonly data: T } | { readonly status: 'hidden' | 'unavailable' }

export const getConnections = createServerFn({ method: 'GET' }).handler(async () => {
  const { readConnections } = await import('./oauth.server')
  return readConnections()
})

export const getApps = createServerFn({ method: 'GET' }).handler(async () => {
  const { readApps } = await import('./oauth.server')
  return readApps()
})

/** The app, and on a native create or regenerate's landing, its new client secret. */
export const getApp = createServerFn({ method: 'GET' })
  .inputValidator((id: unknown) => {
    if (typeof id !== 'string' || !isAppId(id)) throw new Error('Invalid app ID')
    return id
  })
  .handler(async ({ data }) => {
    const { readApp } = await import('./oauth.server')
    return readApp(data)
  })

export const isAppId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

/** What a connection may do, in the consent screen's words. */
export const consentScopes: Record<IdentityOAuthScope, string> = {
  'profile:read': 'See your display name and user ID',
  'logs:read': 'Read and export your logs',
  'logs:write': 'Add, edit and delete any of your logs, including ones you added yourself',
}

/** What an app may ask for, in the New app form's words. */
export const formScopes: Record<IdentityOAuthScope, string> = {
  'profile:read': 'See the user’s display name and user ID',
  'logs:read': 'Read and export logs',
  'logs:write': 'Add, edit and delete logs',
}

export type AppStatus = IdentityOAuthApp['status']

export const statusLabels: Record<AppStatus, string> = {
  needs_review: 'Not reviewed by Tadoku',
  approved: 'Approved',
  suspended: 'Suspended',
  rejected: 'Rejected',
}

/** Only an unreviewed or approved app can change its permissions, redirect URLs or secret. */
export const isActive = (status: AppStatus) => status === 'needs_review' || status === 'approved'

export const unreviewedLimit = 25

export function connectedUsers({ status, connected_users: count }: IdentityOAuthApp) {
  if (status === 'needs_review') return `${count} of ${unreviewedLimit} users connected`
  return count === 1 ? '1 user connected' : `${count} users connected`
}

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * A day such as `13 Dec`, with the year when it isn't the year of `now`. UTC, so the server and every browser render
 * the same text.
 */
export function shortDate(timestamp: string, now: number) {
  const date = new Date(timestamp)
  const day = `${date.getUTCDate()} ${months[date.getUTCMonth()]}`
  return date.getUTCFullYear() === new Date(now).getUTCFullYear() ? day : `${day} ${date.getUTCFullYear()}`
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
const units = [['year', 525_600], ['month', 43_200], ['day', 1_440], ['hour', 60], ['minute', 1]] as const

/** How long ago, such as `2 hours ago` or `yesterday`, in whole units of the largest that fits. */
export function ago(timestamp: string, now: number) {
  const minutes = Math.max(0, (now - Date.parse(timestamp)) / 60_000)
  const [unit, size] = units.find(([, length]) => minutes >= length) ?? ['second', 1 / 60]
  return relative.format(-Math.trunc(minutes / size), unit)
}

/** The search of the Apps pages: an open view, a native landing, and a native refusal with its form. */
export type AppSearch = {
  readonly view?: 'edit' | 'regenerate' | 'delete'
  readonly remove?: string
  readonly created?: 1
  readonly regenerated?: 1
  readonly saved?: 1
  readonly error?: Code
  readonly form?: Operation
  readonly line?: number
}

const flag = (value: unknown) => ([true, 1, '1'].includes(value as never) ? 1 as const : undefined)

/** Parses untrusted query parameters, and its own output. */
export function appSearch(search: Record<string, unknown>): AppSearch {
  const line = Number(search.line)
  return {
    view: (['edit', 'regenerate', 'delete'] as const).find(view => view === search.view),
    remove: typeof search.remove === 'string' && isAppId(search.remove) ? search.remove : undefined,
    created: flag(search.created),
    regenerated: flag(search.regenerated),
    saved: flag(search.saved),
    error: isCode(search.error) ? search.error : undefined,
    form: typeof search.form === 'string' && isOperation(search.form) ? search.form : undefined,
    line: Number.isSafeInteger(line) && line > 0 ? line : undefined,
  }
}

/** The native refusal of this form, and the values its message names. */
export function nativeError(search: AppSearch, form: Operation) {
  return search.form === form ? search.error : undefined
}

export const settingsBack = { href: '/settings?tab=apps', label: 'Back to account settings' }

/** Login that returns to this page, for a write only a fresh session can make. */
export function useLoginAgain() {
  const { origin } = useIdentity()
  const here = `${origin}${useLocation({ select: location => location.pathname })}`
  return continuation(here, origin) ? withReturnTo('/login', here) : '/login'
}
