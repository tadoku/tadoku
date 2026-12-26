import { expect, type Locator, type Page, type Request } from '@playwright/test'

// Start observing before the click. By the time hydration fails, the login document and early modules can
// already have fallen out of Playwright's recent requests. Stop before the credentials are entered.
export async function waitForLoginForm(page: Page, link?: Locator) {
  const email = page.getByLabel('Email')
  let document: Request | undefined
  const scripts: Request[] = []
  const record = (request: Request) => {
    if (request.resourceType() === 'document') document = request
    if (request.resourceType() === 'script') scripts.push(request)
  }
  let pageErrors = 0
  let heading: string | undefined
  const onError = () => { pageErrors++ }
  page.on('request', record)
  page.on('pageerror', onError)
  try {
    await link?.click()
    // The login document and its scripts can take longer to load than React takes to hydrate the form.
    await page.waitForLoadState('load')
    await expect.poll(async () => {
      // Tells authv2's "can't reach your account" page, served with a 200, from a login page that didn't hydrate.
      [heading] = await page.getByRole('heading', { level: 1 }).allTextContents()
      return email.evaluateAll(([input]) => {
        if (!input) return 'missing'
        return Object.keys(input).some(key => key.startsWith('__reactProps')) ? 'hydrated' : 'rendered'
      })
    }, { timeout: 15_000 }).toBe('hydrated')
  } catch (error) {
    // CI output is public. Omit queries, headers, bodies and browser error messages.
    const path = new URL(page.url()).pathname
    const failed = scripts.flatMap(request => {
      const response = request.existingResponse()
      if (!request.failure() && response?.ok()) return []
      const file = new URL(request.url()).pathname.match(/\/([\w.-]+\.(?:[cm]?js|tsx?))$/)?.[1]
      return [{ file, status: request.failure() ? 'failed' : response?.status() ?? 'pending' }]
    })
    console.error('Login did not hydrate', {
      route: ['/', '/login', '/logs/new', '/pages/manual', '/settings'].includes(path) ? path : 'other',
      status: document?.existingResponse()?.status(),
      heading,
      scripts: scripts.length,
      failed,
      pageErrors,
    })
    throw error
  } finally {
    page.off('request', record)
    page.off('pageerror', onError)
  }
  return email
}
