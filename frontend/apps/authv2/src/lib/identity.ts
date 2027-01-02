import {
  identityAccountDelete,
  identityLoginCreate,
  identityLogout,
  identityOAuthAppCreate,
  identityOAuthAppDelete,
  identityOAuthAppSecretRegenerate,
  identityOAuthAppUpdate,
  identityOAuthAuthorizationDecide,
  identityOAuthConnectionAllowLogAttribution,
  identityOAuthConnectionDelete,
  identityOAuthDeviceDecide,
  identityPasswordUpdate,
  identityProfileUpdate,
  identityRecoveryCreate,
  identityRegistrationCreate,
  immersionProfileAvatarRefresh,
  zIdentityErrorResponse,
  zIdentityOAuthErrorResponse,
  type IdentityErrorResponse,
  type IdentityOAuthErrorResponse,
  type IdentityOAuthScope,
} from 'api-client'

type Values = Record<string, string>

/**
 * Where one call reaches the identity API, and the headers or credentials its side of the boundary needs. Headers are
 * a plain record: generated operations with a JSON body spread them, which would drop a `Headers` instance.
 */
export type Transport = {
  readonly baseUrl: string
  readonly headers?: Readonly<Record<string, string>>
  readonly credentials?: RequestCredentials
}

type Request = Transport & {
  readonly cache: RequestCache
  readonly redirect: RequestRedirect
  readonly signal: AbortSignal
}
type Send = (request: Request, values: Values) => Promise<{ data?: unknown; error?: unknown; response?: Response }>

/** The permission checkboxes of New app and Edit, by form field, in the order the API lists scopes. */
export const scopeFields = { scope_profile: 'profile:read', scope_read: 'logs:read', scope_write: 'logs:write' } as const

/** The checked permissions of a form; a checkbox posts `on`. */
const scopes = (v: Values) => Object.entries(scopeFields).flatMap(([field, scope]): IdentityOAuthScope[] => v[field] === 'on' ? [scope] : [])

const lines = (v: Values) => (v.redirect_uris ?? '').split(/\r?\n/).map(line => line.trim())

/** One redirect URL per non-blank line, trimmed. */
const redirectUris = (v: Values) => lines(v).filter(Boolean)

/** The field's line number of the API's 1-based redirect URL, which counts only the non-blank lines sent. */
function fieldLine(v: Values, sent: number) {
  const index = lines(v).flatMap((line, at) => line ? [at + 1] : [])[sent - 1]
  return index ?? sent
}

const appPage = (v: Values, view: string) => `/apps/${encodeURIComponent(v.id ?? '')}?view=${view}`

/** The generated API operation behind each account form, sent with only that form's fields. */
export const operations = {
  login: {
    page: '/login',
    send: (request, v) => identityLoginCreate({ ...request, body: { email: v.email, password: v.password } }),
  },
  register: {
    page: '/register',
    send: (request, v) => identityRegistrationCreate({
      ...request,
      body: { display_name: v.display_name, email: v.email, password: v.password, ...(v.favorite_book ? { favorite_book: v.favorite_book } : {}) },
    }),
  },
  recover: {
    page: '/recovery',
    send: (request, v) => identityRecoveryCreate({ ...request, body: { email: v.email, return_to: v.return_to } }),
  },
  'display-name': {
    page: '/',
    send: (request, v) => identityProfileUpdate({ ...request, body: { display_name: v.display_name } }),
  },
  email: {
    page: '/',
    send: (request, v) => identityProfileUpdate({ ...request, body: { email: v.email } }),
  },
  password: {
    page: '/',
    send: (request, v) => identityPasswordUpdate({ ...request, body: { password: v.password } }),
  },
  avatar: {
    page: '/',
    send: request => immersionProfileAvatarRefresh(request),
  },
  logout: {
    page: '/',
    send: request => identityLogout(request),
  },
  'delete-account': {
    page: '/delete-account',
    send: (request, v) => identityAccountDelete({ ...request, body: { email: v.email } }),
  },
  'app-create': {
    page: '/apps/new',
    send: (request, v) => identityOAuthAppCreate({
      ...request,
      body: { ...(v.publish === 'on' && { publish: true }), name: v.name ?? '', scopes: scopes(v), server: v.server === 'on', redirect_uris: redirectUris(v) },
    }),
  },
  'app-update': {
    page: v => appPage(v, 'edit'),
    send: (request, v) => identityOAuthAppUpdate({
      ...request,
      path: { id: v.id ?? '' },
      body: { ...(v.publish === 'on' && { publish: true }), scopes: scopes(v), redirect_uris: redirectUris(v) },
    }),
  },
  'app-secret': {
    page: v => appPage(v, 'regenerate'),
    send: (request, v) => identityOAuthAppSecretRegenerate({ ...request, path: { id: v.id ?? '' } }),
  },
  'app-delete': {
    page: v => appPage(v, 'delete'),
    send: (request, v) => identityOAuthAppDelete({ ...request, path: { id: v.id ?? '' } }),
  },
  'connection-credit': {
    page: v => `/settings?tab=apps&credit=${encodeURIComponent(v.app_id ?? '')}`,
    send: (request, v) => identityOAuthConnectionAllowLogAttribution({ ...request, path: { app_id: v.app_id ?? '' } }),
  },
  'connection-delete': {
    page: v => `/settings?tab=apps&remove=${encodeURIComponent(v.app_id ?? '')}`,
    send: (request, v) => identityOAuthConnectionDelete({ ...request, path: { app_id: v.app_id ?? '' } }),
  },
  'oauth-decide': {
    page: '/oauth/error',
    send: (request, v) => identityOAuthAuthorizationDecide({ ...request, body: { query: v.query ?? '', ...consentAnswer(v) } }),
  },
  'device-decide': {
    page: v => `/device?${new URLSearchParams({ user_code: v.user_code ?? '' })}`,
    send: (request, v) => identityOAuthDeviceDecide({ ...request, body: { user_code: v.user_code ?? '', ...consentAnswer(v) } }),
  },
} satisfies Record<string, { page: string | ((values: Values) => string); send: Send }>

function consentAnswer(values: Values) {
  const allow = values.allow === 'true'
  return { allow, ...(allow && values.disclosed === '1' && { allow_log_attribution: true }) }
}

export type Operation = keyof typeof operations

export function isOperation(name: string): name is Operation {
  return Object.hasOwn(operations, name)
}

/**
 * Identity API error codes, plus `unauthorized` for a 401 without one, `unchanged_email` for a Settings email
 * submission that sent nothing because the address wasn't edited, and `unconfirmed` when no readable answer came back,
 * so the change may or may not have been made.
 */
export type Code = NonNullable<IdentityErrorResponse['code'] | IdentityOAuthErrorResponse['code']>
  | 'unauthorized' | 'unchanged_email' | 'unconfirmed'

export function isCode(value: unknown): value is Code {
  return value === 'unauthorized' || value === 'unchanged_email' || value === 'unconfirmed'
    || (value !== undefined && zIdentityErrorResponse.shape.code.safeParse(value).success)
    || (value !== undefined && zIdentityOAuthErrorResponse.shape.code.safeParse(value).success)
}

/** An address as an email input shows it: browsers drop its line breaks and surrounding ASCII whitespace. */
function shownEmail(address: string) {
  return address.replace(/[\r\n]/g, '').replace(/^[\t\f ]+|[\t\f ]+$/g, '')
}

/** `line` is the Redirect URLs field line, from 1, that an app refusal concerns. */
export type Result = { ok: true; response: Response; data?: unknown } | { ok: false; code: Code; line?: number }

/** Sends a form's values through its identity operation and reads the answer, failing closed on anything unexpected. */
export async function sendIdentity(operation: Operation, transport: Transport, values: Values): Promise<Result> {
  // The email form also carries the stored address, which its input can't always hold unchanged. Sending the shown
  // address would ask the API to change an address the visitor never edited.
  if (operation === 'email' && values.current_email !== undefined && values.email === shownEmail(values.current_email)) {
    return { ok: false, code: 'unchanged_email' }
  }
  const { data, error, response } = await operations[operation].send({
    ...transport,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  }, values).catch(() => ({ data: undefined, error: undefined, response: undefined }))
  if (!response || (response.ok && error !== undefined)) return { ok: false, code: 'unconfirmed' }
  if (response.ok) return { ok: true, response, data }
  const body = zIdentityErrorResponse.safeParse(error)
  if (body.success && body.data.code) return { ok: false, code: body.data.code }
  const app = zIdentityOAuthErrorResponse.safeParse(error)
  if (app.success && app.data.code) {
    return { ok: false, code: app.data.code, line: app.data.line && fieldLine(values, app.data.line) }
  }
  return { ok: false, code: response.status === 401 ? 'unauthorized' : 'unavailable' }
}

export type Problem = {
  readonly code: Code
  readonly message: string
  readonly field?: 'display_name' | 'email' | 'password' | 'name' | 'redirect_uris'
  /** Settings problems that a fresh login resolves. */
  readonly reauthenticate?: boolean
}

/**
 * Describes an identity error code from the operation that returned it. Pass the submitted values to explain a
 * rejected password precisely; app operations name the app from `app_name` and a redirect URL line from `line`.
 */
export function problemFor(code: Code, operation: Operation, values?: Record<string, string>): Problem {
  return { code, ...(describeApp(code, operation, values ?? {}) ?? describe(code, operation, values)) }
}

const appMessages: Partial<Record<Operation, (app: string) => { refused: string; unconfirmed: string }>> = {
  'app-create': () => ({
    refused: 'Your app wasn’t created. Try again.',
    unconfirmed: 'We couldn’t confirm that your app was created. Check your apps before trying again.',
  }),
  'app-update': () => ({
    refused: 'Nothing changed. Try saving again.',
    unconfirmed: 'We couldn’t confirm whether your changes were saved. Saving again is safe.',
  }),
  'app-secret': () => ({
    refused: 'We couldn’t replace the secret. Nothing changed.',
    unconfirmed: 'We couldn’t show the new secret. If the old one no longer works, regenerate the secret.',
  }),
  'app-delete': app => ({
    refused: `We couldn’t delete ${app}. Nothing changed.`,
    unconfirmed: 'We couldn’t confirm the deletion. Check your apps before trying again.',
  }),
  'connection-credit': app => ({
    refused: `We couldn’t show ${app} on new logs. Nothing changed.`,
    unconfirmed: `We couldn’t confirm whether ${app} will appear on new logs. Reload to check.`,
  }),
  'connection-delete': app => ({
    refused: `We couldn’t disconnect ${app}. Nothing changed.`,
    unconfirmed: `We couldn’t confirm whether ${app} is still connected. Reload to check.`,
  }),
}

/** The copy for Your apps and Connected apps refusals; undefined for every other operation. */
function describeApp(code: Code, operation: Operation, values: Record<string, string>): Omit<Problem, 'code'> | undefined {
  const messages = appMessages[operation]?.(values.app_name ?? 'the app')
  if (!messages) return
  switch (code) { // incomplete-switches: describeApp
    case 'app_name_required':
      return { field: 'name', message: 'Enter an app name.' }
    case 'invalid_app_name':
      return { field: 'name', message: appNameMessage }
    case 'app_name_format':
      return { field: 'name', message: 'Choose a different app name.' }
    case 'scopes_required':
      return { message: 'Choose at least one permission.' }
    case 'invalid_redirect_uri':
      return { field: 'redirect_uris', message: `Enter a valid redirect URL on line ${values.line || 1}.` }
    case 'wildcard_redirect_uri':
      return { field: 'redirect_uris', message: `Use the full URL on line ${values.line || 1}. Wildcards aren’t allowed.` }
    case 'app_limit_reached':
      return { message: 'You’ve reached the limit of 5 apps per account.' }
    case 'banned_account':
      return { message: 'Your account is banned, so you can’t connect or create apps. Nothing changed.' }
    case 'unauthorized':
    case 'invalid_origin':
      return
    case 'unavailable':
    case 'unconfirmed':
      return { message: messages.unconfirmed }
    default:
      return { message: messages.refused }
  }
}

function describe(code: Code, operation: Operation, values?: Record<string, string>): Omit<Problem, 'code'> {
  switch (code) { // incomplete-switches: describe
    case 'wrong_password':
      return { message: 'That email and password don’t match. Try again, or reset your password.' }
    case 'throttled':
      return operation === 'register'
        ? { message: 'Too many sign-up attempts from your network. Wait 15 minutes, then try again.' }
        : { message: 'Too many login attempts. Wait 15 minutes, then try again.' }
    case 'email_taken':
      return { field: 'email', message: 'This email is already registered. Log in or reset your password instead.' }
    case 'stale_session':
      return {
        reauthenticate: true,
        message: operation === 'delete-account'
          ? 'Your account wasn’t deleted. Log in again to delete it.'
          : 'Nothing was changed. Log in again to change your email or password.',
      }
    case 'unauthorized':
      return { reauthenticate: true, message: 'Your session has ended. Log in again to continue.' }
    case 'invalid_display_name':
      return { field: 'display_name', message: displayNameMessage }
    case 'invalid_email':
      return { field: 'email', message: 'Enter a valid email address.' }
    case 'unchanged_email':
      return { field: 'email', message: 'This is already your email address. Enter a different one to change it.' }
    case 'invalid_password':
      return {
        field: 'password',
        message: values?.password === undefined
          ? 'Use 8 or more characters, at most 72 bytes, that aren’t too similar to your email.'
          : passwordProblem(values.password) ?? 'This password is too similar to your email. Choose something else.',
      }
    case 'invalid_origin':
      return { message: 'This request didn’t come from a Tadoku page. Reload the page and try again.' }
    case 'invalid_return_to':
      return { message: 'The link you followed has a return address Tadoku doesn’t allow.' }
    case 'invalid_recovery_token':
      return { message: 'This recovery link is invalid or has expired. Request a new one.' }
    case 'confirmation_mismatch':
      return { field: 'email', message: 'This doesn’t match your account’s email address. Check it and try again.' }
    case 'admin_account':
      return { message: 'Administrator accounts can’t be deleted. Ask another administrator to remove your role first.' }
    case 'banned_account':
      return { message: 'This account can’t be deleted here. Contact Tadoku support to delete it.' }
    case 'not_implemented':
    case 'unavailable':
    case 'unconfirmed':
      return { message: 'Something went wrong on our side. Try again in a moment.' }
    default:
      // App refusals reach here only from the app operations, which describeApp answers.
      return { message: 'Something went wrong on our side. Try again in a moment.' }
  }
}

const appNameMessage = 'Use 3 to 40 characters for the app name.'

/** The API's app name rule: 3 to 40 characters once trimmed. */
export function appNameProblem(name: string) {
  if (!name.trim()) return 'Enter an app name.'
  const length = [...name.trim()].length
  if (length < 3 || length > 40) return appNameMessage
}

export function emailProblem(email: string) {
  if (!email.trim()) return 'Enter your email address.'
  if (!/^[^\s@]+@[^\s@]+$/u.test(email.trim())) return 'Enter a valid email address.'
}

const displayNameMessage = 'Use 2 to 32 characters, including a visible one.'

export function displayNameProblem(name: string) {
  // Match Go's strings.TrimSpace, including U+0085 and excluding U+FEFF.
  const trimmed = name.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
  const length = [...trimmed].length
  if (length < 2 || length > 32) return displayNameMessage
}

export function passwordProblem(password: string) {
  if ([...password].length < 8) return 'Use at least 8 characters.'
  if (new TextEncoder().encode(password).length > 72) {
    return 'Use at most 72 bytes. Shorten it, or use fewer accented or non-Latin characters.'
  }
}

const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const allowedHost = new RegExp([
  '^(?:(?:account|admin|authv2|next)\\.)?tadoku\\.(?:app|lab)$',
  `^${label}(?:\\.(?:account|admin|authv2|next))?\\.(?:tadoku\\.lab|preview\\.tadoku\\.app)$`,
].join('|'))

/** Bytes Go's url.QueryEscape produces, which the identity API uses to build the Settings URL. */
function queryEscapedLength(value: string) {
  let length = 0
  for (const byte of new TextEncoder().encode(value)) {
    const unreserved = (byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a)
      || byte === 0x2d || byte === 0x2e || byte === 0x5f || byte === 0x7e || byte === 0x20
    length += unreserved ? 1 : 3
  }
  return length
}

/**
 * Parses an untrusted return_to into a destination the identity API would also accept: HTTPS on an allowed Tadoku
 * host, with the longest Settings URL that carries it, recovery's `?edit=password&return_to=`, within 2,048 bytes.
 * Anything else has no continuation.
 */
export function continuation(raw: unknown, origin: string): string | undefined {
  if (typeof raw !== 'string' || /[\s\\]/u.test(raw)) return
  const authority = /^https:\/\/([^/?#]*)/iu.exec(raw)?.[1]?.toLowerCase()
  if (!authority || !allowedHost.test(authority)) return
  if (new TextEncoder().encode(`${origin}/?edit=password&return_to=`).length + queryEscapedLength(raw) > 2048) return
  if (URL.canParse(raw) && new URL(raw).hostname === authority) return raw
}

export function withReturnTo(path: string, destination: string | undefined) {
  if (!destination) return path
  return `${path}${path.includes('?') ? '&' : '?'}return_to=${encodeURIComponent(destination)}`
}

/**
 * Login that comes back to the delete page, keeping its trusted continuation. `reauth` asks a signed-in visitor for a
 * fresh login under a banner.
 */
export function deleteAccountLogin(origin: string, next: string | undefined, reauth: boolean) {
  const page = `${origin}/delete-account`
  // A continuation too long to nest in the page's own URL is dropped, not the return to the page.
  const here = [withReturnTo(page, next), page].find(url => continuation(url, origin))
  return withReturnTo(reauth ? '/login?reauth=1' : '/login', here)
}
