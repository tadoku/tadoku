import type { Locator, Page } from '@playwright/test'
import { api, branch, expect, webv3 } from './logging-fixtures'

export const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

export const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
export const editor = (page: Page, name: RegExp) => page.getByRole('textbox', { name })
export const titleBox = (page: Page) => page.getByRole('textbox', { name: 'Title', exact: true })
export const publishing = (page: Page) => page.getByRole('complementary', { name: 'Publishing' })
/** Write confirmations show as toasts; the newest is first, while a closed one animates out. */
export const toasts = (page: Page) => page.getByRole('region', { name: 'Notifications' })
export const toasted = (page: Page, text: string) => toasts(page).getByText(text, { exact: true }).first()
/** Waits for `leave` to close the toast that holds `undo`, and presses `undo` once while the toast closes. */
export async function pressWhileClosing(undo: Locator, leave: () => Promise<void>) {
  await undo.evaluate(button => new MutationObserver((_, observer) => {
    if (!button.closest('[data-ending-style]')) return
    observer.disconnect()
    ;(button as HTMLElement).click()
    document.body.dataset.pressed = 'late'
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-ending-style'] }))
  await leave()
  await expect(undo.page().locator('body')).toHaveAttribute('data-pressed', 'late')
  await expect(undo).toHaveCount(0)
}
export const statusRow = (page: Page) => publishing(page).getByRole('region', { name: 'Status' })
export const preview = (page: Page) => page.getByRole('region', { name: 'Preview' })
export const slugBox = (page: Page) => publishing(page).getByRole('textbox', { name: 'Slug', exact: true })
export const publishAt = (page: Page) => publishing(page).getByLabel('Publish at (UTC)')
export const adminSections = (page: Page) => page.getByRole('navigation', { name: 'Admin sections' })
export const documents = (page: Page, plural: string) => page.getByRole('list', { name: plural })
export const documentLink = (page: Page, plural: string, title: string) =>
  documents(page, plural).getByRole('link', { name: new RegExp(`^${title}\\b`) })
export const namespaceButton = (page: Page) => page.getByRole('button', { name: /^Namespace: / })
export const namespaceList = (page: Page) => page.getByRole('list', { name: 'Namespaces' })
export const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

/** A list row's status, which its dot shows and the end of its accessible name says. */
export async function expectRowStatus(row: Locator, status: 'Draft' | 'Scheduled' | 'Published') {
  await expect(row).toHaveAccessibleName(new RegExp(`, ${status}$`))
  await expect(row.locator(`[title="${status}"]`)).toBeVisible()
}

/** Chooses a state change from the actions on the status row's label line. */
export async function changeStatus(page: Page, action: string) {
  await statusRow(page).getByRole('button', { name: action, exact: true }).click()
}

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
  await expect(page.getByRole('form', { name: 'New post' })).toBeVisible({ timeout: 15_000 })
  await expect(publishing(page).getByText('Draft', { exact: true })).toBeVisible()
  await titleBox(page).fill(title)
  await typeContent(page, /^Content/, body)
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${encodeURIComponent(namespace)}/[0-9a-f-]{36}$`), { timeout: 15_000 })
  await expect(page.getByRole('form', { name: 'Edit post' })).toBeVisible({ timeout: 15_000 })
  return new URL(page.url()).pathname
}

export async function deleteOpen(page: Page, kind: 'post' | 'page') {
  await publishing(page).getByRole('button', { name: `Delete ${kind}…` }).click()
  await page.getByRole('dialog', { name: /^Delete “.*”\?$/ }).getByRole('button', { name: `Delete ${kind}`, exact: true }).click()
}
