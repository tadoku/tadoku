import { expect, type Locator, type Page, type Request } from '@playwright/test'

const headings = ['Log in', 'We can’t reach your account right now']
const outcome = (request: Request) => request.failure() ? 'failed' : request.existingResponse()?.status() ?? 'pending'

/**
 * Waits for authv2's login form to hydrate, when React has attached its props to the Email field, and returns that
 * field. Pass the link that opens the login page so its document and scripts are observed from the click; a page that
 * is already navigating reports only the requests that follow.
 */
export async function waitForLoginForm(page: Page, link?: Locator) {
  const email = page.getByLabel('Email')
  let document: Request | undefined
  const scripts: Request[] = []
  const record = (request: Request) => {
    if (request.resourceType() === 'document') {
      document = request
      scripts.length = 0
    } else if (request.resourceType() === 'script') scripts.push(request)
  }
  let pageErrors = 0
  let heading: string | undefined
  const onError = () => { pageErrors++ }
  page.on('request', record)
  page.on('pageerror', onError)
  try {
    await link?.click()
    await expect.poll(async () => {
      // Until the login document commits, the page that linked here is still the one being read.
      if (URL.parse(page.url())?.pathname !== '/login') return 'navigating'
      // Tells authv2's "can't reach your account" page, served with a 200, from a login page that didn't hydrate.
      heading = (await page.getByRole('heading', { level: 1 }).allTextContents())[0]
      return email.evaluateAll(([input]) => {
        if (!input) return 'missing'
        return Object.keys(input).some(key => key.startsWith('__reactProps')) ? 'hydrated' : 'rendered'
      })
    }, { timeout: 15_000 }).toBe('hydrated')
  } catch (error) {
    // CI output is public. Print only known routes and headings, script file names, statuses and counts.
    const path = URL.parse(page.url())?.pathname
    console.error('Login did not hydrate', {
      route: path && ['/', '/login', '/logs/new', '/pages/manual', '/settings'].includes(path) ? path : 'other',
      status: document && outcome(document),
      heading: heading === undefined || headings.includes(heading.trim()) ? heading?.trim() : 'other',
      scripts: scripts.length,
      failed: scripts.filter(request => request.failure() || !request.existingResponse()?.ok()).map(request => ({
        file: URL.parse(request.url())?.pathname.match(/\/([\w.-]+\.(?:[cm]?js|tsx?))$/)?.[1],
        status: outcome(request),
      })),
      pageErrors,
    })
    throw error
  } finally {
    page.off('request', record)
    page.off('pageerror', onError)
  }
  return email
}
