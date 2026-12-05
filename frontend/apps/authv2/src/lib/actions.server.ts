import { getRequestHeader } from '@tanstack/react-start/server'
import { isThemeChoice, themeCookie } from 'paper-ui'
import {
  continuation, deleteAccountLogin, isOperation, operations, problemFor, sendIdentity, withReturnTo, type Operation,
} from './identity'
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
    if (length > 16_384) {
      await reader.cancel()
      return
    }
    chunks.push(value)
  }
  const form = new URLSearchParams(new TextDecoder().decode(Buffer.concat(chunks)))
  if ([...form.keys()].some(key => form.getAll(key).length !== 1)) return
  return form
}

function success(operation: Operation, next: string | undefined) {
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
      return '/login'
    case 'delete-account':
      return '/deleted'
  }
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

  const { page } = operations[name]
  const form = await readForm(request)
  const next = continuation(form?.get('return_to'), urls.origin)
  const redirect = (location: string) => {
    headers.set('Location', new URL(location, urls.origin).href)
    return new Response(null, { status: 303, headers })
  }
  // A failed fresh login keeps its banner.
  const reauth = name === 'login' && form?.get('reauth') === '1' ? '&reauth=1' : ''
  const failure = (code: string) => redirect(withReturnTo(`${page}?error=${code}&form=${name}${reauth}`, next))
  if (!form) return failure('invalid_origin')

  const values = Object.fromEntries(form)
  if (name === 'recover') values.return_to = next ?? urls.webUrl
  // Always set user-agent: when it is missing, Node's fetch sends its own, which the API would record as the browser's.
  const forwarded: Record<string, string> = {
    Accept: 'application/json',
    Origin: urls.origin,
    'user-agent': getRequestHeader('user-agent') ?? '',
  }
  for (const header of ['cookie', 'x-dev-branch']) {
    const value = getRequestHeader(header)
    if (value) forwarded[header] = value
  }
  const result = await sendIdentity(name, { baseUrl: urls.apiUrl, headers: forwarded }, values)
  if (!result.ok) {
    if (name === 'logout' && result.code === 'unauthorized') return redirect('/login')
    if (name === 'delete-account' && problemFor(result.code, name).reauthenticate) {
      return redirect(deleteAccountLogin(urls.origin, next, true))
    }
    return failure(result.code)
  }
  for (const cookie of result.response.headers.getSetCookie()) headers.append('Set-Cookie', cookie)
  return redirect(success(name, next))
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
