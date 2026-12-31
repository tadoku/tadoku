import type { BrowserContext, Page } from '@playwright/test'
import { expect, hydrated, reader } from './logging-fixtures'
import { apiJson } from './standings'

export async function openContests(page: Page, context: BrowserContext, contestId: string) {
  await page.goto('/admin')
  await hydrated(page)
  return openModeration(page, context, contestId)
}

export async function openModeration(page: Page, context: BrowserContext, contestId: string) {
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Moderation' }).click()
  await page.getByRole('combobox', { name: 'Contest type' }).selectOption('community')
  await expect(page).toHaveURL(url => url.searchParams.get('type') === 'community')
  const picker = page.getByRole('combobox', { name: 'Switch contest' })
  // Other journeys also create contests that start today.
  for (let index = 0; ; index++) {
    const list = await apiJson<{ contests: { id: string }[]; next_page_token: string }>(context.request,
      `/immersion/admin/contests?official=false&page_size=20&page=${index}`)
    if (list.contests.some(item => item.id === contestId)) break
    expect(list.next_page_token).not.toBe('')
    await page.getByRole('navigation', { name: 'Contest pages' }).getByRole('link', { name: 'Next page' }).click()
    await expect(page).toHaveURL(url => url.searchParams.get('contests') === String(index + 2))
  }
  return picker
}

export async function replaceJapaneseWithSpanish(page: Page, adminContext: BrowserContext, contestId: string) {
  const picker = await openModeration(page, adminContext, contestId)
  await picker.selectOption(contestId)
  await expect(page.getByRole('heading', { name: reader.name, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Update registration' }).click()
  await page.getByRole('combobox', { name: 'Languages' }).fill('Spanish')
  await page.getByRole('option', { name: 'Spanish', exact: true }).click()
  await page.getByRole('button', { name: 'Remove Japanese' }).click()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText(/0 logs · Spanish/)).toBeVisible()
}
