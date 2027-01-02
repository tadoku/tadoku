import { useLocation } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import type { IdentityOAuthApp, IdentityOAuthConnection, IdentityOAuthConsent, IdentityOAuthScope } from 'api-client'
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

/**
 * The authorize page's next step. `login` sends the user to log in, again with `reauth`, and back. `decided` marks a
 * refused approval of a request the user had already allowed.
 */
export type Authorization =
  | { readonly status: 'hidden' | 'unavailable' }
  | { readonly status: 'login'; readonly reauth?: boolean }
  | { readonly status: 'refused'; readonly code?: Code; readonly decided?: true; readonly app?: string }
  | { readonly status: 'redirect'; readonly location: string }
  | { readonly status: 'consent'; readonly consent: IdentityOAuthConsent }

export const getAuthorization = createServerFn({ method: 'GET' }).handler(async () => {
  const { readAuthorization } = await import('./oauth.server')
  return readAuthorization()
})

/** What the code page knows about the approval that sent it the code: the app, whether it asked for more, and when the code expires. */
export type CodeHandOff = { readonly app: string; readonly more: boolean; readonly expires_at: number }

/** The device page's step: the entry form with its refusal, or the app's consent. `app` names the app a decision answered. */
export type Device =
  | { readonly status: 'hidden' | 'unavailable' | 'login' }
  | { readonly status: 'entry'; readonly problem?: Code | 'required'; readonly wait?: number; readonly app?: string }
  | { readonly status: 'consent'; readonly consent: IdentityOAuthConsent }

export const getDevice = createServerFn({ method: 'GET' })
  .inputValidator((code: unknown) => (typeof code === 'string' ? code.slice(0, 32) : undefined))
  .handler(async ({ data }) => {
    const { readDevice } = await import('./oauth.server')
    return readDevice(data)
  })

/** A user code as devices show it, `BCDF-GHJK`, from what the user typed. */
export function displayUserCode(entered: string) {
  const letters = entered.toUpperCase().replace(/[\s-]/g, '')
  return letters.length === 8 ? `${letters.slice(0, 4)}-${letters.slice(4)}` : letters
}

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

/** Why the device page refused a code, with the wait Tadoku answered for too many attempts. */
export function deviceProblem(problem: Code | 'required', wait = 900) {
  switch (problem) { // incomplete-switches: deviceProblem
    case 'required':
      return 'Enter a code.'
    case 'device_code_invalid':
      return 'Check the code in your app or on your device and try again.'
    case 'device_code_expired':
      return 'This code has expired. Get a new one from the app or device.'
    case 'device_code_used':
      return 'This code has already been used. Get a new one from the app or device.'
    case 'throttled':
      return `Too many attempts. Try again in ${wait < 60 ? count(wait, 'second') : count(Math.ceil(wait / 60), 'minute')}.`
    default:
      return 'Something went wrong on our side. Try again in a moment.'
  }
}

export const getSignInPage = createServerFn({ method: 'GET' }).handler(async () => {
  const { readSignInPage } = await import('./oauth.server')
  return readSignInPage()
})

export const isAppId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

/** Settings → Apps, the one page that lists connected apps and the account's own apps. */
export const appsHref = '/settings?tab=apps'

export const logCreditDisclosure = (app: string) => `Anyone who can see a log added by ${app} will see the app’s name.`

/** What a connection may do, in the consent screen's words. */
export const consentScopes: Record<IdentityOAuthScope, readonly string[]> = {
  'profile:read': ['See your display name and user ID'],
  'logs:read': ['Read and export your logs'],
  'logs:write': ['Add, edit and delete any of your logs, including ones you added yourself', 'Choose which of your logs count toward contests you’ve joined'],
}

/** What each scope lets an app do, and what it doesn't, from the v1 API's contracts. */
export const scopeAccess: Record<IdentityOAuthScope, { readonly summary: string; readonly grants: readonly string[]; readonly limits: readonly string[] }> = {
  'profile:read': { summary: 'User ID and display name', grants: ['User ID and display name'], limits: ['Email, password and settings'] },
  'logs:read': { summary: 'List, read and export logs', grants: ['List, read and export logs'], limits: [] },
  'logs:write': {
    summary: 'Create, edit and delete logs · score preview · contest submission',
    grants: ['Create, edit and delete logs', 'Score preview', 'Contest submission: count a log toward contests the user joined'],
    limits: ['Join contests'],
  },
}

/** The scopes in the order every screen lists them. */
export const allScopes = Object.keys(scopeAccess) as IdentityOAuthScope[]

export type AppStatus = IdentityOAuthApp['status']

export const statusLabels: Record<AppStatus, string> = {
  needs_review: 'Unreviewed',
  approved: 'Approved',
  suspended: 'Suspended',
  rejected: 'Rejected',
}

/** Only an unreviewed or approved app can change its permissions, redirect URLs or secret. */
export const isActive = (status: AppStatus) => status === 'needs_review' || status === 'approved'

export const unreviewedLimit = 25

/** How many users an app has, out of the limit while Tadoku hasn't reviewed it. */
export function connectedUsers({ status, connected_users: count }: IdentityOAuthApp) {
  if (status === 'needs_review') return `${count} of ${unreviewedLimit} users`
  return count === 1 ? '1 user' : `${count} users`
}

export const clientType = (app: IdentityOAuthApp) => app.has_secret ? 'Server client' : 'Public client'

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

/** When a connection's app last used its access, as a sentence starts it. */
export function lastUsed(connection: IdentityOAuthConnection, readAt: number) {
  const used = connection.last_used_at ? ago(connection.last_used_at, readAt) : 'Not used yet'
  return used.charAt(0).toUpperCase() + used.slice(1)
}

/** A suspension or rejection, as one word. */
export const standing = (status: IdentityOAuthApp['status']) => status === 'suspended' ? 'Suspended' : status === 'rejected' ? 'Rejected' : null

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

export const settingsBack = { href: appsHref, label: 'Apps' }

/** Login that returns to this page, for a write only a fresh session can make. */
export function useLoginAgain() {
  const { origin } = useIdentity()
  const here = `${origin}${useLocation({ select: location => location.pathname })}`
  return continuation(here, origin) ? withReturnTo('/login', here) : '/login'
}

const requestCodes = {
  unknown_client: 'We couldn’t find this app.',
  invalid_redirect_uri: 'This app’s return address isn’t registered with Tadoku. Contact the app developer.',
  app_not_active: 'This app isn’t available',
} as const

/**
 * Why an authorize request stopped on Tadoku. A request the API refused names its fault or is a broken link; an
 * approval that failed names its reason or says nothing changed, which trying again may fix.
 */
export function oauthProblem(code: Code | undefined, decided: boolean, app = 'This app') {
  if (code && code in requestCodes) return { message: requestCodes[code as keyof typeof requestCodes] }
  if (!decided) return { message: 'This link doesn’t work. Open a new one from the app.' }
  switch (code) { // incomplete-switches: oauthProblem
    case 'banned_account':
      return { message: 'Your account is banned, so you can’t connect or create apps. Nothing changed.' }
    case 'app_full':
      return { message: `${app} can’t accept more than 25 users until Tadoku approves it. Nothing was shared with it.` }
    default:
      return confirmedFailure(code)
        ? { message: 'We couldn’t connect the app. Nothing changed. Try again.', retry: true }
        : { message: 'Something went wrong on our side. Try again in a moment.', retry: true }
  }
}

/** Whether a failed write was refused by the API, so nothing changed, rather than left without an answer. */
export function confirmedFailure(code: Code | undefined) {
  return code !== undefined && code !== 'unconfirmed' && code !== 'unavailable'
}

/** What the app still can't do once approved, from the permissions it would then have. */
export function consentLimits(scopes: readonly IdentityOAuthScope[]) {
  const read = scopes.includes('logs:read')
  const write = scopes.includes('logs:write')
  return [
    !read && !write && 'Read or change your logs',
    read && !write && 'Add, edit or delete logs',
    write && !read && 'Read or export your logs',
    write && 'Join contests for you',
    'See your email or password',
    'Change your settings or delete your account',
  ].filter(line => typeof line === 'string')
}
