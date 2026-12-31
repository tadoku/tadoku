import { expect, type Frame, type Locator, type Page, type Request } from '@playwright/test'
import { env } from './env'

const headings = ['Log in', 'We can’t reach your account right now']
function outcome(request: Request) {
  const response = request.existingResponse()
  // Chromium also reports a load failure for a module that answered 404 or 503.
  if (response && !response.ok()) return response.status()
  return request.failure() ? 'failed' : response?.status() ?? 'pending'
}

function scriptName(request: Request) {
  const path = URL.parse(request.url())?.pathname
  if (path === '/@vite/client' || path === '/@react-refresh') return path.slice(1)
  return path?.match(/\/(@?[\w.-]+\.(?:[cm]?js|tsx?))$/)?.[1] ?? 'other'
}

/**
 * Waits for authv2's login form to hydrate, when React has attached its props to the Email field, and returns that
 * field. Pass the link that opens the login page so its document and scripts are observed from the click; a page that
 * is already navigating reports only the requests that follow.
 */
export async function waitForLoginForm(page: Page, link?: Locator) {
  const email = page.getByLabel('Email')
  let document: Request | undefined
  let committed: Request | undefined
  const scripts: Request[] = []
  const record = (request: Request) => {
    if (request.serviceWorker() || !['document', 'script'].includes(request.resourceType())) return
    try {
      if (request.frame() !== page.mainFrame()) return
    } catch (error) {
      // A navigation can precede creation of its frame.
      if (request.isNavigationRequest()) return
      throw error
    }
    if (request.resourceType() === 'document') document = request
    else scripts.push(request)
  }
  let pageErrors = 0
  let refreshed = false
  let heading: string | undefined
  const onNavigation = (frame: Frame) => {
    if (frame !== page.mainFrame() || document === committed) return
    // The outgoing page can still request scripts until the new document commits.
    committed = document
    scripts.length = 0
    heading = undefined
    pageErrors = 0
  }
  const onError = () => { pageErrors++ }
  page.on('request', record)
  page.on('framenavigated', onNavigation)
  page.on('pageerror', onError)
  try {
    await link?.click()
    await expect.poll(async () => {
      // Until the login document commits, the page that linked here is still the one being read.
      const login = URL.parse(page.url())
      if (login?.pathname !== '/login') return 'navigating'
      try {
        // Tells authv2's "can't reach your account" page, served with a 200, from a login page that didn't hydrate.
        heading = (await page.getByRole('heading', { level: 1 }).allTextContents())[0]
        const state = await email.evaluateAll(([input]) => {
          if (!input) return 'missing'
          return Object.keys(input).some(key => key.startsWith('__reactProps')) ? 'hydrated' : 'rendered'
        })
        if (env.releaseGate && state !== 'hydrated' && document === committed &&
          scripts.some(request => request.url().startsWith(`${login.origin}/assets/`) && outcome(request) === 404)) {
          if (refreshed) throw new Error('Authv2 login script still returned 404 after reload.')
          // A rollout can replace the scripts named by the login HTML. Fetch fresh HTML before entering credentials.
          refreshed = true
          await page.reload({ waitUntil: 'commit' })
        }
        return state
      } catch (error) {
        if (error instanceof Error && error.message.includes('Execution context was destroyed')) return 'navigating'
        throw error
      }
    }, { timeout: 15_000 }).toBe('hydrated')
  } catch (error) {
    if (link && !document) {
      console.error('Login navigation did not start')
      throw error
    }
    // CI output is public. Print only known routes and headings, script file names, statuses and counts.
    if (refreshed) console.error('Authv2 login failed after a script 404. Check the dev rollout and re-run failed jobs once it settles.')
    const pending = document !== committed
    const path = URL.parse(document && (pending || document.failure()) ? document.url() : page.url())?.pathname
    const currentScripts = pending ? [] : scripts
    console.error('Login did not hydrate', {
      route: path && ['/', '/login', '/logs/new', '/pages/manual', '/settings'].includes(path) ? path : 'other',
      status: document && outcome(document),
      heading: pending || !heading ? undefined : headings.includes(heading.trim()) ? heading.trim() : 'other',
      scripts: currentScripts.length,
      failed: currentScripts.filter(request => request.failure() || !request.existingResponse()?.ok()).map(request => ({
        file: scriptName(request),
        status: outcome(request),
      })),
      pageErrors: pending ? undefined : pageErrors,
    })
    throw error
  } finally {
    page.off('request', record)
    page.off('framenavigated', onNavigation)
    page.off('pageerror', onError)
  }
  return email
}
