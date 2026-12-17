import { createHash } from 'node:crypto'
import { getRequest, getRequestHeader, setResponseHeader } from '@tanstack/react-start/server'
import {
  identityOAuthAppFind, identityOAuthAppList, identityOAuthAuthorizationFind, identityOAuthConnectionList, identityOAuthDeviceFind,
} from 'api-client'
import { isCode, sendIdentity } from './identity'
import type { Authorization, CodeHandOff, Device, Read } from './oauth'
import { requestUrls } from './urls.server'

const secretName = 'tadoku-app-secret'
const secretAttributes = (id: string) => `Path=/apps/${encodeURIComponent(id)}; HttpOnly; SameSite=Strict; Secure`

/**
 * Hands a client secret that a native form created to the app's page, the only page that is sent it, for a minute.
 * The page's first load reads and clears it, so the secret is shown once, as the hydrated form shows it.
 */
export function secretCookie(id: string, secret: string) {
  return `${secretName}=${encodeURIComponent(secret)}; Max-Age=60; ${secretAttributes(id)}`
}

function takeSecret(id: string) {
  const value = new RegExp(`(?:^|;\\s*)${secretName}=([^;]*)`).exec(getRequestHeader('cookie') ?? '')?.[1]
  if (!value) return
  setResponseHeader('Set-Cookie', `${secretName}=; Max-Age=0; ${secretAttributes(id)}`)
  return decodeURIComponent(value)
}

function request() {
  const headers: Record<string, string> = { Accept: 'application/json' }
  for (const name of ['cookie', 'x-dev-branch']) {
    const value = getRequestHeader(name)
    if (value) headers[name] = value
  }
  return { baseUrl: requestUrls().apiUrl, headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) } as const
}

/** The API answers 404 while oauth-apps is off for the account, which hides every Apps screen. */
async function read<T>(call: Promise<{ data?: T; response?: Response }>): Promise<Read<T>> {
  setResponseHeader('Cache-Control', 'private, no-store')
  const { data, response } = await call.catch(() => ({ data: undefined, response: undefined }))
  if (data) return { status: 'ready', data }
  return response?.status === 404 ? { status: 'hidden' } : { status: 'unavailable' }
}

export const readConnections = () => read(identityOAuthConnectionList(request()))

export const readApps = () => read(identityOAuthAppList(request()))

export async function readApp(id: string) {
  const app = await read(identityOAuthAppFind({ ...request(), path: { id } }))
  return { app, secret: app.status === 'ready' ? takeSecret(id) : undefined }
}

const codeName = 'tadoku-oauth-code'

/** The code page's answer, the code or the error, as a digest the hand-off is bound to. */
function answerDigest(search: URLSearchParams) {
  const code = search.get('code')
  const answer = code === null ? `error:${search.get('error') ?? ''}` : `code:${code}`
  return createHash('sha256').update(answer).digest('base64url').slice(0, 22)
}

/**
 * Hands the app's name and the code's expiry to the code page when Tadoku sends a code there, for the 5 minutes the
 * code lasts, bound to that answer so another code or denial opened with it doesn't name the app. Lax, unlike the
 * secret's cookie, so it also reaches the page after an approval that a link from another site started. It holds
 * nothing secret; the page works without it.
 */
export function codeCookie(location: string, origin: string, app: string, more: boolean) {
  if (!location.startsWith(`${origin}/oauth/code?`)) return
  const answer = answerDigest(new URL(location).searchParams)
  const value = `${Date.now() + 300_000}.${more ? 1 : 0}.${answer}.${Buffer.from(app).toString('base64url')}`
  return `${codeName}=${value}; Max-Age=300; Path=/oauth/code; HttpOnly; SameSite=Lax; Secure`
}

function readHandOff(): CodeHandOff | null {
  const value = new RegExp(`(?:^|;\\s*)${codeName}=(\\d+)\\.([01])\\.([\\w-]{22})\\.([\\w-]*)(?:;|$)`).exec(getRequestHeader('cookie') ?? '')
  const url = new URL(getRequest().url)
  if (!value || url.pathname !== '/oauth/code' || value[3] !== answerDigest(url.searchParams)) return null
  return { expires_at: Number(value[1]), more: value[2] === '1', app: Buffer.from(value[4] ?? '', 'base64url').toString() }
}

/**
 * The sign-in pages can't be framed, and their URLs, which carry the request or the code, aren't sent to other sites.
 * Not no-referrer: under it the browser sends its own forms with `Origin: null`, which the Origin check refuses.
 */
function guard() {
  setResponseHeader('Content-Security-Policy', "frame-ancestors 'none'")
  setResponseHeader('X-Frame-Options', 'DENY')
  setResponseHeader('Referrer-Policy', 'same-origin')
}

/**
 * The authorize page's query string as the browser sent it. The router's location re-encodes it, folding repeated
 * parameters, so it is read from the page's own request; the page is only ever opened by a full load.
 */
function rawQuery() {
  const url = new URL(getRequest().url)
  return url.pathname === '/oauth/authorize' ? url.search.slice(1) : ''
}

/** The authorize page's next step, with its query string. A request the user already allowed is approved here, without asking again. */
export async function readAuthorization(): Promise<Authorization & { query: string }> {
  const query = rawQuery()
  return { ...await authorization(query), query }
}

async function authorization(query: string): Promise<Authorization> {
  setResponseHeader('Cache-Control', 'private, no-store')
  const { data, error, response } = await identityOAuthAuthorizationFind({ ...request(), query: { query } })
    .catch(() => ({ data: undefined, error: undefined, response: undefined }))
  if (response?.status === 404) return { status: 'hidden' }
  if (response?.status === 401) return { status: 'login' }
  guard()
  if (response?.status === 400) {
    const code = (error as { code?: unknown } | undefined)?.code
    return { status: 'refused', code: isCode(code) ? code : undefined }
  }
  if (data?.redirect) return { status: 'redirect', location: data.redirect.location }
  if (!data?.consent) return { status: 'unavailable' }
  if (!data.consent.granted) return { status: 'consent', consent: data.consent }

  const { origin, apiUrl } = requestUrls()
  const headers = { ...request().headers, Origin: origin, 'user-agent': getRequestHeader('user-agent') ?? '' }
  const result = await sendIdentity('oauth-decide', { baseUrl: apiUrl, headers }, { query, allow: 'true' })
  if (!result.ok) {
    if (result.code === 'stale_session' || result.code === 'unauthorized') return { status: 'login', reauth: result.code === 'stale_session' }
    return { status: 'refused', code: result.code, decided: true, app: data.consent.app_name }
  }
  const { location } = result.data as { location: string }
  const handOff = codeCookie(location, origin, data.consent.app_name, false)
  if (handOff) setResponseHeader('Set-Cookie', handOff)
  return { status: 'redirect', location }
}

/** A sign-in page other than consent, behind the oauth-apps flag, with the code page's hand-off if it has one. */
export async function readSignInPage(): Promise<Read<CodeHandOff | null>> {
  const connections = await readConnections()
  if (connections.status === 'hidden') return connections
  guard()
  return { status: 'ready', data: readHandOff() }
}

const deviceName = 'tadoku-oauth-device'

/** Hands the app's name to the device page's answer after a native decision, for a minute. It holds nothing secret. */
export const deviceCookie = (app: string) =>
  `${deviceName}=${Buffer.from(app).toString('base64url')}; Max-Age=60; Path=/device; HttpOnly; SameSite=Strict; Secure`

function deviceApp() {
  const value = new RegExp(`(?:^|;\\s*)${deviceName}=([\\w-]+)(?:;|$)`).exec(getRequestHeader('cookie') ?? '')?.[1]
  return value ? Buffer.from(value, 'base64url').toString() : undefined
}

/** The device page's step for the code the user entered, sent to the API as typed, or the entry form without one. */
export async function readDevice(entered: string | undefined): Promise<Device> {
  if (!entered?.trim()) {
    const connections = await readConnections()
    if (connections.status === 'hidden') return connections
    guard()
    return { status: 'entry', problem: entered === undefined ? undefined : 'required', app: deviceApp() }
  }
  setResponseHeader('Cache-Control', 'private, no-store')
  const { data, error, response } = await identityOAuthDeviceFind({ ...request(), query: { user_code: entered } })
    .catch(() => ({ data: undefined, error: undefined, response: undefined }))
  if (response?.status === 404) return { status: 'hidden' }
  if (response?.status === 401) return { status: 'login' }
  guard()
  if (data) return { status: 'consent', consent: data }
  const code = (error as { code?: unknown } | undefined)?.code
  return { status: 'entry', problem: isCode(code) ? code : 'unavailable', wait: Number(response?.headers.get('Retry-After')) || undefined }
}
