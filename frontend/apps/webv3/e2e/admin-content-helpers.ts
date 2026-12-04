import type { Page } from '@playwright/test'
import { api, branch, expect, webv3 } from './logging-fixtures'

export const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

export const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
export const editor = (page: Page, name: RegExp) => page.getByRole('textbox', { name })
export const titleBox = (page: Page) => page.getByRole('textbox', { name: 'Title', exact: true })
export const publishing = (page: Page) => page.getByRole('region', { name: 'Publishing' })
export const dangerZone = (page: Page) => page.getByRole('region', { name: 'Danger zone' })
export const preview = (page: Page) => page.getByRole('region', { name: 'Preview' })
export const adminSections = (page: Page) => page.getByRole('navigation', { name: 'Admin sections' })
export const documents = (page: Page, plural: string) => page.getByRole('list', { name: plural })
export const documentLink = (page: Page, plural: string, title: string) =>
  documents(page, plural).getByRole('link', { name: new RegExp(`^${title}\\b`) })
export const namespaceButton = (page: Page) => page.getByRole('button', { name: /^Namespace: / })
export const namespaceList = (page: Page) => page.getByRole('list', { name: 'Namespaces' })
export const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

/** Replaces CodeMirror's document the way a person does: select everything, then type. */
export async function typeContent(page: Page, name: RegExp, text: string) {
  const box = editor(page, name)
  await box.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(text)
}

export async function proveBranch(context: { request: { get: (url: string) => Promise<{ headers: () => Record<string, string> }> } }) {
  // Writes go to this branch's tenant only.
  expect((await context.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
}

/** Writes a new post in `namespace` from its list's New post action, saves it as a draft and returns its address. */
export async function draftPost(page: Page, namespace: string, title: string, body: string) {
  await page.goto(`/admin/posts/${namespace}`)
  await adminHydrated(page)
  await page.getByRole('link', { name: 'New post' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/posts/${namespace}/new`)
  await expect(publishing(page).getByText('Not saved yet')).toBeVisible()
  await titleBox(page).fill(title)
  await typeContent(page, /^Content/, body)
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${namespace}/[0-9a-f-]{36}$`))
  return new URL(page.url()).pathname
}

export async function deleteOpen(page: Page, kind: 'post' | 'page') {
  await dangerZone(page).getByRole('button', { name: `Delete ${kind}` }).click()
  await page.getByRole('dialog', { name: `Delete ${kind}` }).getByRole('button', { name: 'Delete' }).click()
}
