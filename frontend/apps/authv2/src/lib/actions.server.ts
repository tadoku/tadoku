import { getRequestHeader } from '@tanstack/react-start/server'
import { isThemeChoice, themeCookie } from 'paper-ui'
import {
  continuation, deleteAccountLogin, isOperation, operations, problemFor, sendIdentity, withReturnTo, type Operation,
} from './identity'
import { codeCookie, deviceCookie, secretCookie } from './oauth.server'
import { requestUrls } from './urls.server'

async function readForm(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/x-www-form-urlencoded') return
  const reader = request.body?.getReader()
  if (!reader) return
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    // An app's ten redirect URLs of 2,048 bytes each are 20 KiB before they are encoded.
    if (length > 32_768) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const form = new URLSearchParams(new TextDecoder().decode(Buffer.concat(chunks)))
  // No field may come twice. Counting the distinct keys stays fast on a form of thousands of fields.
  if (new Set(form.keys()).size !== form.size) return
  return form
}

function success(operation: Operation, next: string | undefined, values: Record<string, string>, data: unknown) {
  const app = encodeURIComponent(values.id ?? '')
  switch (operation) {
    case 'login':
    case 'register':
      return next ?? '/'
    case 'recover':
      return withReturnTo('/recovery?sent=1', next)
    case 'avatar':
      return withReturnTo(`/?saved=avatar&fetched=${Date.now()}`, next)
    case 'display-name':
    case 'email':
      return withReturnTo(`/?saved=${operation}`, next)
    case 'password':
      return next ?? '/?saved=password'
    case 'logout':
      return withReturnTo('/login', next)
    case 'delete-account':
      return '/deleted'
    case 'app-create':
      return `/apps/${encodeURIComponent((data as { app: { id: string } }).app.id)}?created=1`
    case 'app-update':
      return `/apps/${app}?saved=1`
    case 'app-secret':
      return `/apps/${app}?regenerated=1`
    case 'app-delete':
    case 'connection-credit':
    case 'connection-delete':
      return '/settings?tab=apps'
    case 'oauth-decide':
      return (data as { location: string }).location
    case 'device-decide':
      return `/device?result=${values.allow === 'true' ? 'connected' : values.more === '1' ? 'unchanged' : 'denied'}`
  }
}

/**
 * The client secret a create or regenerate answered, which only the next load of the app's page may show. The
 * generated client has already checked the answer's shape.
 */
function newSecret(operation: Operation, values: Record<string, string>, data: unknown) {
  if (operation === 'app-create') {
    const { app, client_secret } = data as { app: { id: string }; client_secret?: string }
    return client_secret ? { id: app.id, secret: client_secret } : undefined
  }
  if (operation === 'app-secret') return { id: values.id ?? '', secret: (data as { client_secret: string }).client_secret }
}

/**
 * Completes a form submitted before hydration or without JavaScript: the same operation the enhanced form sends
 * as JSON, answered with a redirect. Requests must come from this host's own pages.
 */
export async function handleNativeAction(request: Request, name: string) {
  const headers = new Headers({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' })
  if (!isOperation(name)) return new Response('Not found', { status: 404, headers })
  const urls = requestUrls()
  // The account host must itself be an allowed Tadoku app, and the form must come from one of its pages.
  if (request.headers.get('origin') !== urls.origin || !continuation(urls.origin, urls.origin)) {
    return new Response('This request did not come from a Tadoku account page.', { status: 403, headers })
  }

  const operation = operations[name]
  const form = await readForm(request)
  const next = continuation(form?.get('return_to'), urls.origin)
  const redirect = (location: string) => {
    headers.set('Location', new URL(location, urls.origin).href)
    return new Response(null, { status: 303, headers })
  }
  // A failed fresh login keeps its banner.
  const reauth = name === 'login' && form?.get('reauth') === '1' ? '&reauth=1' : ''
  const values: Record<string, string> = form ? Object.fromEntries(form) : {}
  const failure = (code: string, line?: number) => {
    const page = typeof operation.page === 'string' ? operation.page : operation.page(values)
    const query = `error=${code}&form=${name}${reauth}${line ? `&line=${line}` : ''}`
    return redirect(withReturnTo(`${page}${page.includes('?') ? '&' : '?'}${query}`, next))
  }
  if (form === null && name.startsWith('app-')) return redirect('/settings?tab=apps&app_form_too_large=1')
  if (!form) return failure('invalid_origin')

  if (name === 'recover') values.return_to = next ?? urls.webUrl
  // Always set user-agent: when it is missing, Node's fetch sends its own, which the API would record as the browser's.
  const forwarded: Record<string, string> = {
    Accept: 'application/json',
    Origin: urls.origin,
    'user-agent': getRequestHeader('user-agent') ?? '',
  }
  for (const header of ['cookie', 'x-dev-branch', 'x-real-ip']) {
    const value = getRequestHeader(header)
    if (value) forwarded[header] = value
  }
  const result = await sendIdentity(name, { baseUrl: urls.apiUrl, headers: forwarded }, values)
  if (!result.ok) {
    if (name === 'logout' && result.code === 'unauthorized') return redirect(withReturnTo('/login', next))
    if (name === 'delete-account' && problemFor(result.code, name).reauthenticate) {
      return redirect(deleteAccountLogin(urls.origin, next, true))
    }
    if (name === 'oauth-decide' || name === 'device-decide') {
      // Consent comes back to the request: after a fresh login, or to show that the app is now full.
      if (result.code === 'stale_session') return redirect(withReturnTo('/login?reauth=1', next))
      if (result.code === 'unauthorized') return redirect(withReturnTo('/login', next))
      if (result.code === 'app_full' && next) return redirect(next)
    }
    return failure(result.code, result.line)
  }
  for (const cookie of result.response.headers.getSetCookie()) headers.append('Set-Cookie', cookie)
  const secret = newSecret(name, values, result.data)
  if (secret) headers.append('Set-Cookie', secretCookie(secret.id, secret.secret))
  const location = success(name, next, values, result.data)
  const code = name === 'oauth-decide' && codeCookie(location, urls.origin, values.app_name ?? '', values.more === '1')
  if (code) headers.append('Set-Cookie', code)
  if (name === 'device-decide') headers.append('Set-Cookie', deviceCookie(values.app_name ?? ''))
  return redirect(location)
}

/**
 * Stores a theme picked before hydration or without JavaScript, in the same shared cookie `chooseTheme()` writes once
 * hydrated, and returns to Appearance. Requests must come from this host's own pages. The cookie is all it changes, so
 * unlike identity operations it accepts any account host, including a plain-HTTP loopback one.
 */
export async function handleThemeAction(request: Request) {
  const headers = new Headers({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' })
  const origin = request.headers.get('origin')
  const page = origin && URL.canParse(origin) ? new URL(origin) : undefined
  if (!page || page.host !== getRequestHeader('host')?.toLowerCase()) {
    return new Response('This request did not come from a Tadoku account page.', { status: 403, headers })
  }

  const urls = requestUrls()
  const form = await readForm(request)
  const theme = form?.get('theme')
  if (isThemeChoice(theme)) {
    headers.append('Set-Cookie', themeCookie(theme, page.hostname, urls.webUrl, page.protocol === 'https:'))
  }
  // Relative, so the browser stays on the scheme it used.
  headers.set('Location', withReturnTo('/settings?tab=appearance', continuation(form?.get('return_to'), urls.origin)))
  return new Response(null, { status: 303, headers })
}
