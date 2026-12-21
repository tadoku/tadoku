import { createServer, type IncomingHttpHeaders } from 'node:http'
import { test, expect, type Browser, type Page, type Route, type TestInfo } from '@playwright/test'
import { stubAvatars, waitForHydration } from './support'

// The identity OAuth operations behind Settings → Apps, answered for the authv2 server and for the browser. The
// specs run on the Settings fixture's server (see README.md): TADOKU_WEB_URL=https://tadoku.lab and TADOKU_API_URL
// pointing at the fixture below. Browser calls to the web host's API are answered in the test and never leave it.
export const enabled = process.env.AUTHV2_SETTINGS_FIXTURE === 'true'
export const host = 'account.tadoku.lab'
const day = 86_400_000

export type Scope = 'profile:read' | 'logs:read' | 'logs:write'
export type App = {
  id: string
  name: string
  client_id: string
  has_secret: boolean
  scopes: Scope[]
  redirect_uris: string[]
  status: 'needs_review' | 'approved' | 'suspended' | 'rejected'
  moderation?: { at: string; reason: string }
  connected_users: number
  created_at: string
}
export type Connection = {
  app_id: string
  app_name: string
  owner_display_name: string
  status: 'needs_review' | 'approved' | 'suspended'
  scopes: Scope[]
  connected_at: string
  last_used_at?: string
}
type Write = { method: string; path: string; origin?: string; cookie?: string; body?: unknown }

export const id = (n: number) => `00000000-0000-4000-8000-00000000010${n}`
export const year = new Date().getUTCFullYear()

export function seedApps(): App[] {
  return [
    {
      id: id(1), name: 'Shiori', client_id: 'tdk_app_5h2n8v4d', has_secret: true, scopes: ['profile:read', 'logs:read', 'logs:write'],
      redirect_uris: [], status: 'needs_review', connected_users: 3, created_at: `${year}-12-13T09:00:00Z`,
    },
    {
      id: id(2), name: 'Reading Tracker CLI', client_id: 'tdk_app_9q3r7t2m', has_secret: false, scopes: ['profile:read', 'logs:read'],
      redirect_uris: ['https://tracker.example.test/callback', 'http://127.0.0.1/callback'], status: 'approved', connected_users: 1,
      created_at: `${year}-12-03T09:00:00Z`,
    },
    {
      id: id(3), name: 'Log Spammer', client_id: 'tdk_app_2c7p4w1q', has_secret: true, scopes: ['logs:write'], redirect_uris: [],
      status: 'suspended', moderation: { at: `${year}-12-14T09:00:00Z`, reason: 'Duplicate logs' }, connected_users: 0,
      created_at: `${year}-12-01T09:00:00Z`,
    },
    {
      id: id(4), name: 'Full House', client_id: 'tdk_app_8k4j2h6g', has_secret: false, scopes: ['profile:read'], redirect_uris: [],
      status: 'needs_review', connected_users: 25, created_at: `${year - 1}-11-20T09:00:00Z`,
    },
  ]
}

export function seedConnections(now: number): Connection[] {
  return [
    {
      app_id: id(2), app_name: 'Reading Tracker CLI', owner_display_name: 'kana_dev', status: 'needs_review',
      scopes: ['profile:read', 'logs:read'], connected_at: `${year}-12-03T10:00:00Z`, last_used_at: new Date(now - 2 * 3_600_000).toISOString(),
    },
    {
      app_id: id(1), app_name: 'Shiori', owner_display_name: 'Anton', status: 'approved',
      scopes: ['profile:read', 'logs:read', 'logs:write'], connected_at: `${year}-12-13T10:00:00Z`, last_used_at: new Date(now - 1.2 * day).toISOString(),
    },
    {
      app_id: id(3), app_name: 'Log Spammer', owner_display_name: 'spam', status: 'suspended',
      scopes: ['logs:write'], connected_at: `${year}-12-01T10:00:00Z`,
    },
  ]
}

export const state = {
  flag: true,
  apps: seedApps(),
  connections: seedConnections(Date.now()),
  /** The next write's answer instead of the fixture's own, once. */
  refuse: undefined as Answer | undefined,
  writes: [] as Write[],
  guest: false,
  /** The session read fails, as in an identity API outage. */
  sessionDown: false,
  /** The authorize page's find answer, and the query strings it was asked about. */
  find: { status: 200, body: { consent: seedConsent() } } as Answer,
  finds: [] as string[],
  /** The authorize page's decide answer. */
  decide: { status: 200, body: { location: 'http://127.0.0.1:8765/callback?code=c0de&state=s&iss=https%3A%2F%2Faccount.tadoku.lab' } } as Answer,
  /** The device page's find answer, the user codes it was asked about, and its decide answer. */
  device: { status: 200, body: seedConsent() } as Answer,
  deviceFinds: [] as string[],
  deviceDecide: { status: 204 } as Answer,
}

/** The authorize request the consent and code-page specs send, with a repeated, encoded state. */
export const query = 'response_type=code&client_id=tdk_app_9q3r7t2m&redirect_uri=http%3A%2F%2F127.0.0.1%3A8765%2Fcallback'
  + '&scope=profile%3Aread+logs%3Aread&state=a%2Bb%20c&state=again&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
  + '&code_challenge_method=S256'
export const authorize = `/oauth/authorize?${query}`
export const accountHeaders = { Host: host, Cookie: 'tadoku_session_fixture=visitor' }
export const consent = (changes: Partial<ReturnType<typeof seedConsent>>) => ({ status: 200, body: { consent: { ...seedConsent(), ...changes } } })
export const codePage = `https://${host}/oauth/code?code=ABCD-1234&state=s&iss=https%3A%2F%2Faccount.tadoku.lab`
export const handOffCookie = [/^tadoku-oauth-code=/, /HttpOnly/i, /SameSite=Lax/i, /Path=\/oauth\/code(;|$)/, /Max-Age=300/, /Secure/]

/** What Find answers for Reading Tracker CLI's first sign-in with profile and log reading. */
export function seedConsent() {
  return {
    app_id: id(2), app_name: 'Reading Tracker CLI', owner_display_name: 'kana_dev', reviewed: false,
    scopes: ['profile:read', 'logs:read'] as Scope[], granted_scopes: [] as Scope[], code_page: false, granted: false, full: false,
  }
}

function reset() {
  state.guest = false
  state.sessionDown = false
  state.find = { status: 200, body: { consent: seedConsent() } }
  state.finds = []
  state.decide = { status: 200, body: { location: 'http://127.0.0.1:8765/callback?code=c0de&state=s&iss=https%3A%2F%2Faccount.tadoku.lab' } }
  state.device = { status: 200, body: seedConsent() }
  state.deviceFinds = []
  state.deviceDecide = { status: 204 }
  state.flag = true
  state.apps = seedApps()
  state.connections = seedConnections(Date.now())
  state.refuse = undefined
  state.writes = []
}

export type Answer = { status: number; body?: unknown; headers?: Record<string, string> }

/** The identity OAuth operations as the API answers them, for the server's reads and writes and the browser's writes. */
function answer(method: string, url: string, body: unknown, headers: { origin?: string; cookie?: string }): Answer {
  const notFound = { status: 404, body: { message: 'not found' } }
  if (!state.flag) return notFound
  // With the flag on for everyone, a guest is asked to log in.
  if (state.guest) return { status: 401, body: { message: 'unauthorized' } }
  const [path, search = ''] = url.split('?')
  if (path === '/identity/oauth/authorization' && method === 'GET') {
    state.finds.push(new URLSearchParams(search).get('query') ?? '')
    return state.find
  }
  if (path === '/identity/oauth/device' && method === 'GET') {
    state.deviceFinds.push(new URLSearchParams(search).get('user_code') ?? '')
    return state.device
  }
  if (method !== 'GET') {
    state.writes.push({ method, path, ...headers, ...(body === undefined ? {} : { body }) })
    if (state.refuse) {
      const refusal = state.refuse
      state.refuse = undefined
      return refusal
    }
  }
  if (path === '/identity/oauth/authorization') return state.decide
  if (path === '/identity/oauth/device') return state.deviceDecide
  if (path === '/identity/logout') return { status: 204 }
  if (path === '/identity/oauth/connections') return { status: 200, body: { connections: state.connections } }
  const connection = /^\/identity\/oauth\/connections\/([^/]+)$/.exec(path)
  if (connection && method === 'DELETE') {
    state.connections = state.connections.filter(each => each.app_id !== connection[1])
    return { status: 204 }
  }
  if (path === '/identity/oauth/apps' && method === 'GET') return { status: 200, body: { apps: state.apps } }
  if (path === '/identity/oauth/apps' && method === 'POST') {
    const input = body as { name: string; scopes: Scope[]; server: boolean; redirect_uris: string[] }
    const app: App = {
      id: id(9), name: input.name, client_id: 'tdk_app_newnewne', has_secret: input.server, scopes: input.scopes,
      redirect_uris: input.redirect_uris, status: 'needs_review', connected_users: 0, created_at: new Date().toISOString(),
    }
    state.apps = [app, ...state.apps]
    return { status: 201, body: input.server ? { app, client_secret: 'tdk_secret_created' } : { app } }
  }
  const match = /^\/identity\/oauth\/apps\/([^/]+)(\/secret)?$/.exec(path)
  const app = match && state.apps.find(each => each.id === match[1])
  if (!app) return notFound
  if (match[2]) return { status: 200, body: { client_secret: 'tdk_secret_regenerated' } }
  if (method === 'GET') return { status: 200, body: app }
  if (method === 'PUT') {
    Object.assign(app, body)
    return { status: 200, body: app }
  }
  state.apps = state.apps.filter(each => each !== app)
  return { status: 204 }
}

const guest = JSON.stringify({ account: null, recent_login: false })
const session = JSON.stringify({
  account: {
    id: '00000000-0000-4000-8000-000000000001', email: 'reader@example.test', display_name: 'Reader',
    created_at: '2026-01-01T00:00:00Z', authenticated_at: '2026-01-01T00:00:00Z',
  },
  recent_login: true,
})

const header = (headers: IncomingHttpHeaders, name: string) => headers[name]?.toString()

export const fixture = createServer((request, response) => {
  const path = (request.url ?? '').replace(/^\/api\/internal/, '')
  if (path === '/identity/session') {
    if (state.sessionDown) return void response.writeHead(503).end()
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(state.guest ? guest : session)
    return
  }
  const chunks: Buffer[] = []
  request.on('data', chunk => chunks.push(chunk))
  request.on('end', () => {
    const text = Buffer.concat(chunks).toString('utf8')
    const result = answer(request.method ?? 'GET', path, text ? JSON.parse(text) : undefined, {
      origin: header(request.headers, 'origin'), cookie: header(request.headers, 'cookie'),
    })
    if (result.body === undefined) return response.writeHead(result.status, result.headers).end()
    response.writeHead(result.status, { 'Content-Type': 'application/json', ...result.headers }).end(JSON.stringify(result.body))
  })
})

async function answerBrowser(route: Route) {
  const request = route.request()
  const cors = { 'Access-Control-Allow-Origin': await request.headerValue('origin') ?? '*', 'Access-Control-Allow-Credentials': 'true' }
  if (request.method() === 'OPTIONS') {
    return route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'POST, PUT, DELETE', 'Access-Control-Allow-Headers': 'content-type' } })
  }
  const path = new URL(request.url()).pathname.replace(/^\/api\/internal/, '')
  const result = answer(request.method(), path, request.postData() ? request.postDataJSON() : undefined, {})
  return route.fulfill({
    status: result.status,
    headers: cors,
    ...(result.body === undefined ? {} : { contentType: 'application/json', body: JSON.stringify(result.body) }),
  })
}

export function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  // The browser logs each refusal a test asks the API for; those are not page errors.
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  return errors
}

export async function open(page: Page, path: string) {
  await page.goto(path)
  await waitForHydration(page)
}

export const forwarded = (method: string, path: string, body?: unknown): Write => ({
  method, path, origin: `https://${host}`, cookie: 'tadoku_session_fixture=visitor', ...(body === undefined ? {} : { body }),
})

/** Loads the page's documents as the account host, so links and forms that carry this host's URLs render them. */
export async function asAccountHost(page: Page) {
  await page.route(url => !url.pathname.startsWith('/actions/'), async route => {
    if (route.request().resourceType() !== 'document') return route.fallback()
    const response = await route.fetch({ headers: { ...route.request().headers(), host, cookie: 'tadoku_session_fixture=visitor' }, maxRedirects: 0 })
    return route.fulfill({ response })
  })
}

/**
 * A page without JavaScript, loaded as the account host, whose native form posts the test captures and replays as the account host, so the
 * server's Origin check applies. `submit` answers the redirect's path and query and the cookies it set.
 */
export async function nativePage(browser: Browser, testInfo: TestInfo) {
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, javaScriptEnabled: false })
  const page = await context.newPage()
  await asAccountHost(page)
  let posted: { path: string; type?: string; body: string } | undefined
  await page.route('**/actions/*', async route => {
    const submitted = route.request()
    posted = { path: new URL(submitted.url()).pathname, type: await submitted.headerValue('content-type') ?? undefined, body: submitted.postData() ?? '' }
    await route.fulfill({ status: 204 })
  })
  const submit = async (button: string) => {
    posted = undefined
    await page.getByRole('main').getByRole('button', { name: button, exact: true }).click()
    await expect.poll(() => posted).toBeDefined()
    state.writes = []
    const response = await page.request.post(posted!.path, {
      data: posted!.body,
      headers: { Host: host, Origin: `https://${host}`, 'Content-Type': posted!.type ?? '', Cookie: 'tadoku_session_fixture=visitor' },
      maxRedirects: 0,
    })
    expect.soft(response.status()).toBe(303)
    expect.soft(response.headers()['cache-control']).toBe('private, no-store')
    const location = new URL(response.headers().location)
    const cookies = response.headersArray().filter(each => each.name.toLowerCase() === 'set-cookie').map(each => each.value)
    // A redirect away from the account host, such as back to an app, keeps its whole URL.
    const to = location.host === host ? `${location.pathname}${location.search}` : location.href
    return { to, posted: new URLSearchParams(posted!.body), cookies }
  }
  return { page, context, submit }
}

export const apps = (page: Page) => page.getByRole('main').getByRole('listitem')
export const row = (page: Page, name: string) => apps(page).filter({ has: page.getByRole('heading', { name, exact: true }) })

/** Serves the fixture for a spec file and resets it before each test. */
export function serveOAuthFixture() {
  test.beforeAll(async () => {
    if (enabled) await new Promise<void>(resolve => fixture.listen(5195, '127.0.0.1', resolve))
  })

  test.afterAll(async () => {
    if (enabled) await new Promise<void>((resolve, reject) => fixture.close(error => error ? reject(error) : resolve()))
  })

  test.beforeEach(async ({ page }) => {
    test.skip(!enabled, 'needs the local settings fixture')
    reset()
    await stubAvatars(page)
    await page.route('https://tadoku.lab/api/internal/identity/oauth/**', answerBrowser)
  })

  test.use({ actionTimeout: 10_000 })
}
