import type { BrowserContext, Page, Route } from '@playwright/test'
import type { ImmersionLanguage } from 'api-client'
import { api, expect, isSaveRequest } from './logging-fixtures'

// The local Vite server can still be compiling the language form after its HTML is visible.
export const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 30_000 })

export const languageList = (page: Page) => page.getByRole('list', { name: /^Languages/ })
export const languageLinks = (page: Page) => languageList(page).getByRole('link')
export const inspector = (page: Page) => page.getByRole('complementary', { name: 'Language settings' })
export const detailTitle = (page: Page) => page.getByRole('heading', { level: 1 })

export async function openLanguages(page: Page, path = '/admin/languages') {
  await page.goto(path)
  await adminHydrated(page)
}

/** A page on the local server signed in as Dev Admin, and the branch's languages. */
export async function localAdmin(server: { url: string }, context: BrowserContext, path = '/admin/languages/jpn') {
  // Browsers keep a Secure cookie from plain-HTTP `localhost` as they would over HTTPS, but not from an IP address.
  const origin = server.url.replace('127.0.0.1', 'localhost')
  await context.addCookies((await context.cookies()).filter(cookie => cookie.name.startsWith('tadoku_session'))
    .map(({ name, value }) => ({ name, value, url: origin })))
  const { languages } = await (await context.request.get(`${api}/immersion/languages`)).json() as { languages: ImmersionLanguage[] }
  // Compile the first page outside the journey's API deadline. A signed-out request would redirect to login.
  const url = origin + path
  await context.request.get(url)
  const page = await context.newPage()
  await openLanguages(page, url)
  return { page, origin, languages }
}

export async function openEnglishDuringSave(page: Page, submit: () => Promise<void>) {
  let hold!: (route: Route) => void
  const pending = new Promise<Route>(resolve => { hold = resolve })
  // The route stays: removing it can leave the list reread that follows the save paused for good.
  await page.route('**/_serverFn/**', route => isSaveRequest(route.request()) ? hold(route) : route.continue())
  await submit()
  const save = await pending
  await languageList(page).getByRole('link', { name: /English/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'English', exact: true })).toBeVisible()
  await save.continue()
  expect((await save.request().response())?.ok()).toBe(true)
}
