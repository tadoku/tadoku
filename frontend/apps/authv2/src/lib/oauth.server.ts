import { getRequestHeader, setResponseHeader } from '@tanstack/react-start/server'
import { identityOAuthAppFind, identityOAuthAppList, identityOAuthConnectionList } from 'api-client'
import type { Read } from './oauth'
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
